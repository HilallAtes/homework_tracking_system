require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env'), quiet: true });
const app = require('./app');

const port = Number(process.env.API_PORT) || 3000;
app.listen(port, () => console.log(`API ${port} portunda çalışıyor`));
