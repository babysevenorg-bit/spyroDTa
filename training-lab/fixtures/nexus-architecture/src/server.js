export function getProfile(id) {
  if (!id) return { status: 400, body: { message: 'Missing id' } };
  return { status: 200, body: { id, display_name: 'Ari', saved_items: [] } };
}
