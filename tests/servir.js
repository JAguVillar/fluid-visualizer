/* Servidor estático mínimo para correr el banco de pruebas.
   El banco necesita fetch() sobre el HTML del visualizador, y file:// no lo
   permite. Sin dependencias: solo node.

     node tests/servir.js
     → abrir http://127.0.0.1:8742/tests/motor.html
*/
const http = require('http'), fs = require('fs'), path = require('path');

const RAIZ = path.join(__dirname, '..');
const TIPOS = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css' };
const PUERTO = 8742;

http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') url = '/tests/motor.html';
  // Nada afuera de la raíz del repo.
  const archivo = path.join(RAIZ, path.normalize(url).replace(/^(\.\.[\/\\])+/, ''));
  if (!archivo.startsWith(RAIZ)){ res.writeHead(403); res.end('afuera del repo'); return; }
  fs.readFile(archivo, (err, buf) => {
    if (err){ res.writeHead(404); res.end('no está: ' + url); return; }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PUERTO, '127.0.0.1', () => {
  console.log('http://127.0.0.1:' + PUERTO + '/tests/motor.html');
});
