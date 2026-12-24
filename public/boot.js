// Se uno script o uno stile non si carica (per esempio durante un aggiornamento), riprova da solo.
addEventListener('error', function (e) {
  var t = e.target;
  if (!t || (t.tagName !== 'SCRIPT' && t.tagName !== 'LINK') || document.querySelector('#app > *')) return;
  var n = 0;
  try { n = +sessionStorage.getItem('burraco.boot') || 0; sessionStorage.setItem('burraco.boot', n + 1); } catch (x) { n = 99; }
  if (n < 6) setTimeout(function () { location.reload(); }, 800 + n * 1200);
  else document.getElementById('app').textContent = 'Il gioco non si è caricato. Controlla la connessione e ricarica la pagina.';
}, true);
