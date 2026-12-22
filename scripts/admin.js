// Live calls cost the platform owner money, so only this script can switch them on for a shop.
import { all, one, update } from '../src/db.js';
const [cmd, id, arg] = process.argv.slice(2);
if (cmd === 'list') console.table(all('SELECT s.id, s.name, u.email, s.call_mode, s.live_approved, s.inbound_number FROM stores s JOIN users u ON u.id = s.user_id'));
else if (['approve', 'revoke', 'number'].includes(cmd) && one('SELECT 1 FROM stores WHERE id = ?', id ?? '')) {
  if (cmd === 'number') update('stores', id, { inbound_number: arg || null });
  else update('stores', id, cmd === 'approve' ? { live_approved: 1 } : { live_approved: 0, call_mode: 'test' });
  console.log('done');
} else {
  console.log('npm run admin -- list | approve <store> | revoke <store> | number <store> [+number]');
  process.exitCode = 1;
}
