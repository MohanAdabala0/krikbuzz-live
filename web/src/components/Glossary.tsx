import { Dialog } from './Dialog.js';

const TERMS: [string, string][] = [
  ['Over', 'Six proper balls from one bowler. 4.3 means four overs and three balls.'],
  ['145/3', 'The batting team has 145 runs and has lost 3 wickets. At 10 wickets their innings ends.'],
  ['Wicket (W)', 'A batter is out and the next one comes in.'],
  ['4 and 6', 'The ball reached the edge of the field. Six if it did not bounce on the way.'],
  ['Wide (wd), no-ball (nb)', 'A bad ball. The batting team gets a run and the ball is bowled again.'],
  ['Bye (b), leg bye (lb)', 'Runs taken when the bat did not touch the ball.'],
  ['Run rate', 'Average runs per over. In a chase, compare it with the rate they need.'],
];

export const Glossary = ({ onClose }: { onClose: () => void }) => (
  <Dialog title="Cricket in one minute" onClose={onClose}>
    <p>Each team bats once, for up to 20 overs. The second team tries to beat the first team's total.</p>
    <dl className="glossary">{TERMS.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
  </Dialog>
);
