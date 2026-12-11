export function isFromWebInputer(slot?: string): boolean {
  if (!slot) return false;
  const clean = slot.trim().toLowerCase();
  return clean === 'from web' || clean === 'from_web' || clean === 'web';
}

export function normalizeSlotIndicatorName(slot?: string): string {
  if (!slot) return '';
  const clean = slot.trim().toLowerCase();
  if (isFromWebInputer(clean)) return 'From Web';
  if (clean === 'adminshp1' || clean === 'adminera' || clean === 'era' || clean === 'adminera@gmail.com' || clean === 'adminera@gmagency.internal') return 'era';
  if (clean === 'adminshp2' || clean === 'admincika' || clean === 'cika' || clean === 'admincika@gmail.com' || clean === 'admincika@gmagency.internal') return 'cika';
  if (clean === 'adminshp3' || clean === 'adminvira' || clean === 'vira' || clean === 'adminvira@gmail.com' || clean === 'adminvira@gmagency.internal') return 'vira';
  if (clean === 'adminshp4' || clean === 'adminarok' || clean === 'arok' || clean === 'adminali' || clean === 'ali' || clean === 'fadhluali' || clean === 'adminarok@gmail.com' || clean === 'adminali@gmail.com' || clean === 'adminarok@gmagency.internal' || clean === 'adminali@gmagency.internal') return 'arok';
  if (clean === 'admin' || clean === 'gmowner' || clean === 'owner' || clean === 'gmowner@gmail.com' || clean === 'admin@gmagency.internal' || clean === 'superadmin') return 'owner';
  if (clean === 'finance' || clean === 'gmfinance' || clean === 'finance@gmagency.internal') return 'finance';
  return clean;
}

export function formatOrderInputerLabel(slot?: string): string {
  if (!slot || !slot.trim()) return '';
  if (isFromWebInputer(slot)) return 'From Web';
  return `diinput oleh ${normalizeSlotIndicatorName(slot)}`;
}
