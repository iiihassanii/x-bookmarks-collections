// Older or partially compatible browsers may expose storage.local without this method.
// Never read or write bookmark data unless the browser enforces trusted contexts.
export async function protectLocalStorage(local) {
  try {
    if (!local || typeof local.setAccessLevel !== 'function') return false;
    const pending=local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
    if (!pending || typeof pending.then !== 'function') return false;
    await pending;
    return true;
  } catch { return false; }
}
