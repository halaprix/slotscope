/** Short owner chip text for a contract name (shared by grid + strip). */
export function ownerChipText(name: string): string {
  const capitals = name.replace(/[^A-Z0-9]/g, '');
  return (capitals.length >= 2 ? capitals : name.toUpperCase()).slice(0, 3);
}
