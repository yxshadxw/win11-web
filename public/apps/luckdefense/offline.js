// 오프라인 플레이: 서비스 워커를 등록해 앱 자산을 기기에 저장합니다.
// 한 번 접속한 뒤에는 인터넷 없이도 혼자 연습 모드를 시작할 수 있어요.
(function () {
  if (!("serviceWorker" in navigator)) return;

  function register() {
    navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(function () {
      // 등록 실패(구형 브라우저/프라이빗 모드 등)해도 온라인 플레이는 그대로 동작합니다.
    });
  }

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
})();
