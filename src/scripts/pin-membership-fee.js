/**
 * Pins the monthly fee of existing members before a price rise, so they keep paying what they pay
 * today while new members pay the new programme price from Settings.
 *
 *   npm run fees:pin:dry        # preview: Sathiyan adults & veterans in badminton/football → ₹1,200
 *   npm run fees:pin:apply      # write User.monthlyFee for them
 *   node src/scripts/pin-membership-fee.js --fee 1200 --programs badminton,football [--apply]
 *
 * Who: current members (role customer, subscribed yes, Sathiyan — no club field) whose fee
 * category is "adult" (champion type adult or veteran; kids and ladies/women are priced
 * separately, see lib/pricing.ts feeCategory) in one of the programmes (User.coachingProgram, or
 * the programme of their sport: Shuttle Badminton → badminton, Football → football, Cricket →
 * cricket, classes → fitness), and who have no special rate yet (User.monthlyFee). Members who
 * already have a special rate are left alone. The owner can change any member's rate afterwards
 * on /admin/fees (Monthly fee), and recording the standard amount clears it.
 *
 * Reads MONGODB_URI / MONGODB_DB from .env.local then .env. Writes only User.monthlyFee.
 */
const path = require('path');
const dotenv = require('dotenv');
const { MongoClient } = require('mongodb');

for (const f of ['.env.local', '.env']) dotenv.config({ path: path.join(process.cwd(), f) });

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const APPLY = args.includes('--apply');
const FEE = Number(flag('fee', '1200'));
const PROGRAMS = String(flag('programs', 'badminton,football')).split(',').map((s) => s.trim()).filter(Boolean);

// Mirrors lib/pricing.ts: programFor (sport → programme) and feeCategory
const SPORT_PROGRAM = { 'Shuttle Badminton': 'badminton', Football: 'football', Cricket: 'cricket' };
const CLASS_SPORTS = ['Yoga', 'Taekwondo', 'Karate', 'Silambam', 'Fitness', 'Academic Tuition'];
const programOf = (u) => u.coachingProgram || SPORT_PROGRAM[u.preferredSport] || (CLASS_SPORTS.includes(u.preferredSport) ? 'fitness' : '');
const isAdultRate = (u) => u.champType !== 'kids' && u.champType !== 'ladies' && String(u.gender || '').toLowerCase() !== 'female';

(async () => {
  const uri = String(process.env.MONGODB_URI || '').trim().replace(/^"/, '').replace(/";?$/, '');
  if (!uri) throw new Error('MONGODB_URI is not set (.env.local / .env)');
  if (!Number.isFinite(FEE) || FEE <= 0) throw new Error('--fee must be a positive amount');
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || 'SathiyanSports');
  const users = db.collection('users');
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: pin ₹${FEE}/month for existing adult & veteran members in ${PROGRAMS.join(', ')}`);

  const current = await users
    .find({ role: 'customer', subscribed: { $in: ['yes', 'Yes'] }, club: { $in: ['sathiyan', null] } })
    .project({ champId: 1, name: 1, champType: 1, gender: 1, preferredSport: 1, coachingProgram: 1, monthlyFee: 1 })
    .toArray();
  const inScope = current.filter((u) => PROGRAMS.includes(programOf(u)) && isAdultRate(u));
  const pin = inScope.filter((u) => !(u.monthlyFee > 0));
  const keep = inScope.filter((u) => u.monthlyFee > 0);

  console.log(`current members: ${current.length}; adult/veteran in ${PROGRAMS.join('/')}: ${inScope.length}`);
  console.log(`  already on a special rate (left alone): ${keep.length}${keep.length ? ' — ' + keep.map((u) => `${u.champId} ₹${u.monthlyFee}`).join(', ') : ''}`);
  console.log(`  to pin at ₹${FEE}: ${pin.length}`);
  const byProgram = {};
  for (const u of pin) byProgram[programOf(u)] = (byProgram[programOf(u)] || 0) + 1;
  console.log('  by programme:', JSON.stringify(byProgram));
  for (const u of pin) console.log(`    ${u.champId}  ${u.name}  (${u.champType}, ${u.preferredSport}${u.coachingProgram ? ', ' + u.coachingProgram : ''})`);

  if (!APPLY) {
    console.log('\nDry run — nothing written. Re-run with --apply to pin these members.');
  } else if (pin.length) {
    const res = await users.updateMany({ _id: { $in: pin.map((u) => u._id) }, $or: [{ monthlyFee: { $exists: false } }, { monthlyFee: null }, { monthlyFee: { $lte: 0 } }] }, { $set: { monthlyFee: FEE } });
    console.log(`\nPinned ${res.modifiedCount} member(s) at ₹${FEE}/month.`);
    const check = await users.countDocuments({ _id: { $in: pin.map((u) => u._id) }, monthlyFee: FEE });
    console.log(`Verified: ${check} of ${pin.length} now carry monthlyFee ${FEE}.`);
  } else {
    console.log('\nNothing to pin.');
  }
  await client.close();
})().catch((e) => {
  console.error('pin-membership-fee failed:', e.message);
  process.exit(1);
});
