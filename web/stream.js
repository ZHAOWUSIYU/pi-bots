// One EventSource per origin, not per tab: the Hub uses HTTP/1.1 and each
// long-lived stream would otherwise occupy one of Chrome's six connections.
const clients = new Set();
let stream;

function openStream() {
  const es = new EventSource('/api/stream');
  for (const type of ['hello', 'error', 'feed', 'feedUpdate', 'delta', 'bots', 'host', 'team', 'task', 'todo', 'progress', 'memoryChanged', 'growth','goal', 'reload']) {
    es.addEventListener(type, e => {
      for (const port of clients) port.postMessage({ type, data: e.data });
    });
  }
  return es;
}

self.onconnect = ({ ports: [port] }) => {
  clients.add(port);
  stream ||= openStream();
  // A late joiner missed the server's hello. Have it fetch a fresh snapshot.
  if (stream.readyState === EventSource.OPEN) port.postMessage({ type: 'hello' });
  function leave() {
    if (!clients.delete(port)) return;
    port.close();
    if (!clients.size) {
      stream.close();
      stream = null;
    }
  }
  port.onmessage = leave; // explicit unsubscribe on pagehide, including BFCache
  port.addEventListener('close', leave);
};
