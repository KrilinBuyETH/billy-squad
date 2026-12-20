// Dépôt GitHub et identifiant de l'application : constantes JS, pas lues dans package.json au runtime.
// electron-builder retire la clé « build » du package.json copié dans l'application installée : ne pas s'appuyer dessus.
// Garder aussi build.publish / build.appId dans package.json (electron-builder en a besoin) ; à garder identiques.
module.exports = {
  REPOSITORY: { provider: "github", owner: "KrilinBuyETH", repo: "billy-squad", private: false },
  APP_ID: "com.billysquad.app",
};
