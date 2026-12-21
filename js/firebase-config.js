/**
 * CONFIGURAÇÃO DO FIREBASE (MODO ONLINE PARA 3 CELULARES)
 * -------------------------------------------------------------------------
 * 1. Crie um projeto gratuito em https://console.firebase.google.com/
 * 2. Ative o Cloud Firestore (Banco de dados Firestore).
 * 3. Registre um app Web (</>) e cole abaixo os dados de firebaseConfig.
 *
 * DICA: Enquanto apiKey contiver "SUA_API_KEY", o jogo entra automaticamente
 * no MODO TESTE LOCAL (sincroniza entre abas do mesmo navegador via
 * BroadcastChannel/localStorage para você testar sem configurar nada).
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCkyYrHvE0auqcG49crFxy2hQo3dplRHfo",
  authDomain: "show-do-quiz.firebaseapp.com",
  projectId: "show-do-quiz",
  storageBucket: "show-do-quiz.firebasestorage.app",
  messagingSenderId: "256919102781",
  appId: "1:256919102781:web:345a8d0b4d5e166a8ad154"
};

window.isFirebaseConfigured = function () {
  const cfg = window.FIREBASE_CONFIG;
  return Boolean(
    cfg &&
    cfg.apiKey &&
    !String(cfg.apiKey).startsWith("SUA_") &&
    cfg.projectId &&
    !String(cfg.projectId).startsWith("SEU_")
  );
};
