export function pairingQrText(payload) {
  if (!payload) throw new Error('Pairing payload is not available');
  return JSON.stringify(payload);
}
