export default {
  async getItem(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  async setItem(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch {}
  },
  async removeItem(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {}
  },
};
