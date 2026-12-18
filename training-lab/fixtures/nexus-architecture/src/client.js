export async function loadProfile(id) {
  const response = await fetch(`/api/profiles/${id}`);
  const profile = await response.json();
  return { name: profile.name, savedItems: profile.savedItems };
}
