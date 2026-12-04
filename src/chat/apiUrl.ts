/** Where the API lives: VITE_API_URL at build time (the Container App), or this site when unset (local dev, behind the Vite proxy). */
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return API_URL + path;
}
