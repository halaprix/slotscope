import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { Utf8IndexMap, type CompilerDiagnostic } from '@slotscope/domain';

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
}

function toCmDiagnostics(diagnostics: readonly CompilerDiagnostic[], source: string): Diagnostic[] {
  const map = new Utf8IndexMap(source);
  const result: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.location === null || diagnostic.location.file !== 'Main.sol') continue;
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
}: SourceEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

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
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...lintKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
          EditorView.contentAttributes.of({ 'aria-label': 'Main.sol source' }),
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

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    const current = view.state.doc.toString();
    const active = diagnosticsSource !== null && diagnosticsSource === current;
    view.dispatch(setDiagnostics(view.state, active ? toCmDiagnostics(diagnostics, current) : []));
  }, [diagnostics, diagnosticsSource, value]);

  return <div ref={containerRef} data-testid="source-editor" />;
}
