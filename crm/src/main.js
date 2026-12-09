/* CRM — entry point. Navigation is rendered at runtime by nav.js once the workspace config is loaded. */
(function (NC) {
  'use strict';
  NC.boot().catch((e) => {
    console.error(e);
    const m = document.getElementById('main');
    m.textContent = (NC.t ? NC.t('The app failed to start:') : 'The app failed to start:') + ' ' + (e && e.message ? e.message : e);
  });
})(globalThis.NC);
