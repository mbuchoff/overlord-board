// What the Triggers button warns of, each { name, text }. These may have no
// chat to show under "Needs you":
// - a job whose latest run couldn't start or failed, with nothing right since
// - an email trigger whose latest email couldn't start its fleet, or reach it
// Those two only until the user dismisses them, and this until it's put right:
// - mail that couldn't be read a few times in a row, while a trigger is on
const MAIL_FAILS = 3;
export const failing = ({ state, runs }) => state === 'on' && runs[0]?.result === 'failed' && !runs[0].dismissed;
export function troubles(data) {
  const { jobs = [], triggers = [], mail = null } = data ?? {};
  const list = [...jobs, ...triggers].filter(failing).map(({ name, runs }) => ({ name, text: runs[0].text }));
  if (mail?.error && mail.fails >= MAIL_FAILS && triggers.some((t) => t.state === 'on')) list.push({ name: 'Email triggers', text: `Your mail can't be read: ${mail.error}` });
  return list;
}
