// One key per distinct order: a retry of the same body reuses it, a changed body gets a new one.
export function createKeyring(newKey = () => crypto.randomUUID()) {
  let last = null;
  return {
    keyFor(body) {
      const content = JSON.stringify(body);
      if (last?.content !== content) last = { content, key: newKey() };
      return last.key;
    },
    // After success, so ordering the same food again is a new order.
    clear() {
      last = null;
    },
  };
}
