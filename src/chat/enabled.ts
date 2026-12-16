/** Build-time switch, from the repository variable CHAT_ENABLED. Only "false" turns the chat off. */
export function chatEnabled() {
  return import.meta.env.VITE_CHAT_ENABLED !== 'false';
}
