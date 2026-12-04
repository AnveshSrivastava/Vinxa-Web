import { createVinxaServer } from './app.js';
import { loadServerConfig } from './config.js';

const config = loadServerConfig();
const { httpServer } = createVinxaServer({ config });

httpServer.listen(config.port, () => {
  console.log(
    `[vinxa-server] listening on http://localhost:${config.port} (liveModel=${config.geminiLiveModel}, mode=${config.geminiLiveMode}, apiKey=${config.geminiApiKey ? 'SET' : 'UNSET'})`
  );
});
