// The signed-in user's access token, kept for the tab's lifetime.
export const session = {
  token: null,
  restore() {
    this.token = sessionStorage.getItem("token");
  },
  save(token) {
    this.token = token;
    sessionStorage.setItem("token", token);
  },
};
