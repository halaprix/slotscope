import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { searchKeymap } from '@codemirror/search';
import { EditorState, StateEffect, StateField, type StateEffectType } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  type DecorationSet,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { solidity } from '@replit/codemirror-lang-solidity';
import { SOURCE_PATH } from '@slotscope/compiler';
import { Utf8IndexMap, type CompilerDiagnostic } from '@slotscope/domain';

/**
 * Dark theming for CodeMirror's own floating widgets.
 *
 * CodeMirror injects its base styles as a StyleModule, so a plain `.cm-tooltip`
 * rule in app.css loses the cascade at equal specificity and the widget keeps
 * its stock light background (#f5f5f5) under our light text. A theme extension
 * is the supported fix: CodeMirror injects it after the base sheet, and
 * `dark: true` makes it pick dark defaults for anything not named here.
 */
const instrumentWidgets = EditorView.theme(
  {
    '.cm-tooltip': {
      background: 'var(--ss-color-raised)',
      border: '1px solid var(--ss-color-border-strong)',
      borderRadius: '2px',
      color: 'var(--ss-color-fg)',
    },
    '.cm-tooltip .cm-tooltip-arrow:before': {
      borderTopColor: 'var(--ss-color-border-strong)',
      borderBottomColor: 'var(--ss-color-border-strong)',
    },
    '.cm-tooltip .cm-tooltip-arrow:after': {
      borderTopColor: 'var(--ss-color-raised)',
      borderBottomColor: 'var(--ss-color-raised)',
    },
    '.cm-tooltip-lint': { fontSize: 'var(--ss-font-size-micro)', maxWidth: '32rem', padding: '0' },
    '.cm-diagnostic': {
      borderLeft: '3px solid var(--ss-color-border-strong)',
      color: 'var(--ss-color-fg)',
      padding: '0.35rem 0.6rem',
    },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--ss-color-error)' },
    '.cm-diagnostic-warning': { borderLeftColor: 'var(--ss-color-warning)' },
    '.cm-diagnostic-info': { borderLeftColor: 'var(--ss-color-label)' },
    '.cm-diagnosticAction': {
      background: 'var(--ss-color-surface)',
      border: '1px solid var(--ss-color-border-strong)',
      color: 'var(--ss-color-fg)',
    },
    // The Ctrl-F panel and its controls.
    '.cm-panels': {
      background: 'var(--ss-color-raised)',
      borderColor: 'var(--ss-color-border-strong)',
      color: 'var(--ss-color-fg)',
    },
    '.cm-panels-bottom': { borderTop: '1px solid var(--ss-color-border-strong)' },
    '.cm-panels-top': { borderBottom: '1px solid var(--ss-color-border-strong)' },
    '.cm-textfield': {
      background: 'var(--ss-color-surface)',
      border: '1px solid var(--ss-color-border-strong)',
      color: 'var(--ss-color-fg)',
    },
    '.cm-button': {
      background: 'var(--ss-color-raised)',
      backgroundImage: 'none',
      border: '1px solid var(--ss-color-border-strong)',
      color: 'var(--ss-color-fg)',
    },
  },
  { dark: true },
);

/**
 * Presentation-only lexical highlighting in the instrument palette.
 * The lezer grammar colors tokens and is NEVER a source of facts — solc
 * output and the AST remain the only semantic truth. Every color holds
 * WCAG AA on the pane; the pin cyan is deliberately absent.
 */
const instrumentHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier], color: 'var(--ss-color-warning)' },
  { tag: [tags.typeName, tags.standard(tags.typeName)], color: 'var(--ss-color-owner-c)' },
  { tag: [tags.number, tags.literal], color: 'var(--ss-color-accent)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--ss-color-owner-b)' },
  {
    tag: [tags.comment, tags.docComment, tags.lineComment, tags.blockComment],
    color: 'var(--ss-color-fg-muted)',
    fontStyle: 'italic',
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.definition(tags.variableName))],
    color: 'var(--ss-color-fg)',
    fontWeight: '600',
  },
  { tag: [tags.definition(tags.variableName), tags.propertyName], color: 'var(--ss-color-fg)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--ss-color-label)' },
  { tag: [tags.bool, tags.atom], color: 'var(--ss-color-owner-a)' },
]);

/** A source range to emphasize, in UTF-8 byte offsets of the compiled source. */
export interface SourceHighlight {
  byteStart: number;
  byteLength: number;
  kind: 'hover' | 'pin';
}

/** A contract's source span plus its owner suffix ('a' | 'b' | 'c'). */
export interface OwnerSpan {
  byteStart: number;
  byteLength: number;
  ownerSuffix: string;
}

export interface SourceEditorProps {
  value: string;
  onChange: (next: string) => void;
  /**
   * Diagnostics for `diagnosticsSource` (UTF-8 byte offsets). They are only
   * rendered while the document still equals that source — markers must never
   * float on edited text they no longer describe.
   */
  diagnostics: readonly CompilerDiagnostic[];
  diagnosticsSource: string | null;
  /** Relation highlights; same doc-must-match rule as diagnostics. */
  highlights: readonly SourceHighlight[];
  /** Owner spine spans (declaring contract per line); same doc rule. */
  ownerSpans?: readonly OwnerSpan[];
  /** Cursor moved: UTF-8 byte offset in the compiled source, or null. */
  onCursorByteOffset?: (byteOffset: number | null) => void;
}

const setHighlights = StateEffect.define<readonly { from: number; to: number; kind: string }[]>();
const setSpineLines = StateEffect.define<readonly { linePos: number; suffix: string }[]>();

/** A decoration StateField rebuilt from its dedicated effect. */
function decorationField<T>(
  effectType: StateEffectType<T>,
  build: (value: T) => DecorationSet,
): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      let next = value.map(tr.changes);
      for (const effect of tr.effects) {
        if (effect.is(effectType)) next = build(effect.value);
      }
      return next;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

const spineField = decorationField(setSpineLines, (lines) =>
  Decoration.set(
    lines.map((line) => Decoration.line({ class: `ss-spine-${line.suffix}` }).range(line.linePos)),
    true,
  ),
);

const highlightField = decorationField(setHighlights, (highlights) =>
  Decoration.set(
    highlights
      .filter((h) => h.to > h.from)
      .map((h) =>
        Decoration.mark({
          class: h.kind === 'pin' ? 'ss-relation-pin' : 'ss-relation-hover',
        }).range(h.from, h.to),
      ),
    true,
  ),
);

/**
 * Dispatch against the mounted view only when the compiled source still
 * matches the CURRENT document (offsets from a stale compile never apply);
 * the active branch gets a ready-made Utf8IndexMap for byte↔code-unit work.
 */
function useDocSyncedDispatch(
  viewRef: { current: EditorView | null },
  diagnosticsSource: string | null,
  deps: readonly unknown[],
  handlers: {
    onActive: (view: EditorView, currentDoc: string, map: Utf8IndexMap) => void;
    onInactive: (view: EditorView) => void;
  },
): void {
  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    const current = view.state.doc.toString();
    if (diagnosticsSource !== null && diagnosticsSource === current) {
      handlers.onActive(view, current, new Utf8IndexMap(current));
    } else {
      handlers.onInactive(view);
    }
    // Callers list their real inputs; the handlers close over them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

function toCmDiagnostics(diagnostics: readonly CompilerDiagnostic[], source: string): Diagnostic[] {
  const map = new Utf8IndexMap(source);
  const result: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.location === null || diagnostic.location.file !== SOURCE_PATH) continue;
    if (diagnostic.location.byteStart + diagnostic.location.byteLength > map.byteLength) continue;
    const from = map.toCodeUnit(diagnostic.location.byteStart);
    const to = map.toCodeUnit(diagnostic.location.byteStart + diagnostic.location.byteLength);
    result.push({
      from,
      to: Math.max(from, to),
      severity:
        diagnostic.severity === 'error'
          ? 'error'
          : diagnostic.severity === 'warning'
            ? 'warning'
            : 'info',
      message: `${diagnostic.code ?? ''} ${diagnostic.message}`.trim(),
    });
  }
  return result;
}

/** Plain-text CodeMirror adapter: no Solidity parser, solc is the only truth. */
export function SourceEditor({
  value,
  onChange,
  diagnostics,
  diagnosticsSource,
  highlights,
  ownerSpans,
  onCursorByteOffset,
}: SourceEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorRef = useRef(onCursorByteOffset);
  onCursorRef.current = onCursorByteOffset;
  const diagnosticsSourceRef = useRef(diagnosticsSource);
  diagnosticsSourceRef.current = diagnosticsSource;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          history(),
          lintGutter(),
          solidity,
          instrumentWidgets,
          syntaxHighlighting(instrumentHighlight),
          highlightField,
          spineField,
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...lintKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
            if (update.selectionSet || update.docChanged) {
              const doc = update.state.doc.toString();
              const compiled = diagnosticsSourceRef.current;
              if (compiled !== null && compiled === doc) {
                const head = update.state.selection.main.head;
                onCursorRef.current?.(new Utf8IndexMap(doc).toByteOffset(head));
              } else {
                onCursorRef.current?.(null);
              }
            }
          }),
          // Explicit tabindex so accessibility tooling recognizes the
          // scrollable editor region as keyboard-reachable content.
          EditorView.contentAttributes.of({ 'aria-label': 'Main.sol source', tabindex: '0' }),
        ],
      }),
      parent: container,
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The view owns the document after mount; `value` only seeds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  useDocSyncedDispatch(viewRef, diagnosticsSource, [diagnostics, diagnosticsSource, value], {
    onActive: (view, current) =>
      view.dispatch(setDiagnostics(view.state, toCmDiagnostics(diagnostics, current))),
    onInactive: (view) => view.dispatch(setDiagnostics(view.state, [])),
  });

  useDocSyncedDispatch(viewRef, diagnosticsSource, [highlights, diagnosticsSource, value], {
    onActive: (view, current, map) => {
      const ranges = highlights
        .filter((h) => h.byteStart + h.byteLength <= map.byteLength)
        .map((h) => ({
          from: map.toCodeUnit(h.byteStart),
          to: map.toCodeUnit(h.byteStart + h.byteLength),
          kind: h.kind,
        }))
        .sort((a, b) => a.from - b.from || a.to - b.to);
      view.dispatch({ effects: setHighlights.of(ranges) });
    },
    onInactive: (view) => view.dispatch({ effects: setHighlights.of([]) }),
  });

  useDocSyncedDispatch(viewRef, diagnosticsSource, [ownerSpans, diagnosticsSource, value], {
    onActive: (view, _current, map) => {
      if (ownerSpans === undefined || ownerSpans.length === 0) {
        view.dispatch({ effects: setSpineLines.of([]) });
        return;
      }
      const lines: { linePos: number; suffix: string }[] = [];
      for (let n = 1; n <= view.state.doc.lines; n += 1) {
        const line = view.state.doc.line(n);
        const lineByte = map.toByteOffset(line.from);
        const span = ownerSpans.find(
          (candidate) =>
            lineByte >= candidate.byteStart &&
            lineByte < candidate.byteStart + candidate.byteLength,
        );
        if (span !== undefined) lines.push({ linePos: line.from, suffix: span.ownerSuffix });
      }
      view.dispatch({ effects: setSpineLines.of(lines) });
    },
    onInactive: (view) => view.dispatch({ effects: setSpineLines.of([]) }),
  });

  return <div ref={containerRef} data-testid="source-editor" />;
}
