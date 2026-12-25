// Build the 11-template parent email preview with sample data.
// Usage: node scripts/build-email-template-preview.js [output-dir]
process.env.BASE_URL = 'https://primimath.com';
const fs = require('fs');
const path = require('path');
const email = require('../lib/email');

const outDir = process.argv[2] || path.join(process.env.HOME, 'workspace/your_files/primi-email-templates');
fs.mkdirSync(outDir, { recursive: true });
const unsub = 'https://primimath.com/api/reminders/unsubscribe?token=sample-token';
const templates = [
  ['1. Parent confirmation', email.parentConfirmationEmail({ studentName: 'Sample Student', confirmUrl: 'https://primimath.com/confirm-email.html?token=sample' })],
  ['2. Registration details', email.registrationDetailsEmail({ studentName: 'Sample Student', grade: 6, divisionLabel: 'Division 1 (grades 4 to 6)', username: 'sample_student', contestDate: '2027-02-27', contestDateLong: 'Saturday, February 27, 2027' })],
  ['3. Registration-open reminder', email.reminderEmail({ type: 'registration', divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: 'Saturday, February 27, 2027', nextContestDateLong: 'Saturday, May 15, 2027', registrationOpensLong: 'Sunday, February 28, 2027', unsubscribeUrl: unsub })],
  ['4. Contest-week reminder', email.reminderEmail({ type: 'contest-week', divisionLabel: 'Division 2 (grades 7 to 8)', contestDateLong: 'Saturday, February 27, 2027', nextContestDateLong: 'Saturday, May 15, 2027', registrationOpensLong: 'Sunday, February 28, 2027', unsubscribeUrl: unsub })],
  ['5. Contest-day morning reminder', email.contestDayEmail({ studentName: 'Sample Student', username: 'sample_student', divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: 'Saturday, February 27, 2027', unsubscribeUrl: unsub })],
  ['6. Forgot username', email.forgotUsernameEmail({ studentName: 'Sample Student', username: 'sample_student' })],
  ['7. Password reset', email.passwordResetEmail({ studentName: 'Sample Student', resetUrl: 'https://primimath.com/reset-password.html?token=sample' })],
  ['8. Bundle purchase receipt', email.bundlePurchaseEmail({ studentName: 'Sample Student', username: 'sample_student', bundleName: 'Starter Bundle', priceLabel: '$9.99', includes: ['2 mock tests', '100 bundle XP', '1 theme color'] })],
  ['9. Official results and solutions', email.resultsEmail({
    contestDateLong: 'Saturday, February 27, 2027',
    nextContestDateLong: 'Saturday, May 15, 2027',
    divisions: [
      { label: 'Division 1 (grades 4 to 6)', top3: [
        { place: 1, username: 'primekid', grade: 6 },
        { place: 2, username: 'numberninja', grade: 5 },
        { place: 3, username: 'fractionfox', grade: 6 },
      ] },
      { label: 'Division 2 (grades 7 to 8)', top3: [
        { place: 1, username: 'algebraace', grade: 8 },
        { place: 2, username: 'geometryguru', grade: 7 },
        { place: 3, username: 'countingcat', grade: 8 },
      ] },
    ],
    raffleWinner: 'raffle_kid (grade 5)',
    solutionsUrl: '/results.html',
    hardestProblemUrl: '/journal.html',
    unsubscribeUrl: unsub,
  })],
  ['10. Prize winner', email.prizeWinnerEmail({ studentName: 'Sample Student', username: 'sample_student', grade: 6, divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: 'Saturday, February 27, 2027', place: 1, isRaffle: false })],
  ['11. Certificate ready', email.certificateReadyEmail({ studentName: 'Sample Student', username: 'sample_student', grade: 6, divisionLabel: 'Division 1 (grades 4 to 6)', contestDateLong: 'Saturday, February 27, 2027', nextContestDateLong: 'Saturday, May 15, 2027', place: 1, certificateType: 'gold', solutionsUrl: '/results.html', unsubscribeUrl: unsub })],
];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Inline each email body (not an iframe) so the preview also
// renders in print/PDF tools that cannot load srcdoc frames.
const emailBody = (html) => html.replace(/^<!DOCTYPE html><html>/, '').replace(/<\/body><\/html>$/, '').replace(/^<body[^>]*>/, '');
const cards = templates.map(([name, built]) =>
  `<section class="card"><h2>${esc(name)}</h2><p class="subject"><strong>Subject:</strong> ${esc(built.subject)}</p>`
  + `<div class="email">${emailBody(built.html)}</div></section>`
).join('\n');
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Primi Math email templates</title>
<style>
body{margin:0;background:#070B14;color:#fff;font-family:Arial,Helvetica,sans-serif;padding:28px}
h1{margin:0 0 8px}.sub{color:#B8C4D6;margin-bottom:24px;line-height:1.5;max-width:980px}
.swatches span{display:inline-block;border-radius:999px;padding:5px 11px;margin:0 6px 8px 0;color:#1A2233;font-size:13px;font-weight:bold}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(650px,1fr));gap:24px}
.card{background:#F4F6FA;color:#1A2233;border-radius:12px;padding:18px;break-inside:avoid}
.card h2{margin:0 0 8px;color:#070B14}.subject{color:#5F6F86;line-height:1.45}
.email{border-radius:8px;overflow:hidden;background:#F4F6FA}
@media(max-width:720px){body{padding:14px}.grid{grid-template-columns:1fr}}
@media print{body{background:#fff;padding:0}.grid{display:block}.card{border-radius:0;padding:12px;page-break-after:always}h1,.sub{color:#1A2233;padding:0 12px}}
</style></head><body>
<h1>Primi Math parent email templates</h1>
<p class="sub">Sample data. Anderson's colors only: navy #070B14, lime #C6F24E, white, light gray #F4F6FA, slate text. One accent, used sparingly. Contest emails carry an unsubscribe link that stops contest emails. Account, purchase, and private prize fulfillment emails can still arrive. Prize winner email never contains gift card codes.</p>
<p class="swatches"><span style="background:#070B14;color:#fff;border:1px solid #3A465C">Navy #070B14</span><span style="background:#C6F24E">Lime #C6F24E</span><span style="background:#ffffff">White</span><span style="background:#F4F6FA">Light gray #F4F6FA</span><span style="background:#6B7A90;color:#fff">Slate</span></p>
<div class="grid">${cards}</div>
</body></html>`;
fs.writeFileSync(path.join(outDir, 'index.html'), html);
console.log('Wrote ' + path.join(outDir, 'index.html') + ' with ' + templates.length + ' templates');
