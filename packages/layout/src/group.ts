import type { StaticStorageLayoutModel, StorageValueCell } from '@slotscope/domain';

/** Group a model's value cells by slot (decimal-string keys, model order). */
export function groupCellsBySlot(
  items: StaticStorageLayoutModel['items'],
): Map<string, StorageValueCell[]> {
  const bySlot = new Map<string, StorageValueCell[]>();
  for (const item of items) {
    if (item.kind !== 'value') continue;
    const key = item.slot.toString();
    const cells = bySlot.get(key);
    if (cells === undefined) bySlot.set(key, [item]);
    else cells.push(item);
  }
  return bySlot;
}
