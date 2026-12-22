require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env'), quiet: true });
const app = require('./app');
const { startCron, startScheduledPublishCron } = require('./notifications/cron');

const port = Number(process.env.API_PORT) || 3000;
app.listen(port, () => console.log(`API ${port} portunda çalışıyor`));

// Birden fazla API kopyası çalıştırılırsa yalnızca birinde açık bırakın: CRON_ENABLED=false
// (teslim hatırlatması ve zamanlanmış yayın birlikte açılır/kapanır)
if (process.env.CRON_ENABLED !== 'false') {
  startCron();
  startScheduledPublishCron();
}
