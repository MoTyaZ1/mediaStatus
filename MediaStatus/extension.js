"use strict";

mountMediaStatus({
  query: age => browser.runtime.sendMessage({ type: "media-status", age }),
  onRequest(showStatus) {
    browser.runtime.onMessage.addListener(message => {
      if (message?.type !== "show-status") return;
      showStatus();
      return Promise.resolve(true);
    });
  }
});
