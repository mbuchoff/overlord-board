import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { fleetName } from './FleetTable.jsx';
import { firstLine } from './question.js';
import { setting } from './setting.js';

// What "Needs you" and focus mode leave out, each on until the user turns it
// off: new answers that are only progress, and what the overlord said
// before the user last dealt with its entry (question.js). Turning one off
// brings back at once what it left out.
export const hideNeedless = setting('overlord-board.hide-needless', 'on');
export const onlyNew = setting('overlord-board.overlord-only-new', 'on');

// The menu with both settings, and the fleets the first one leaves out now
// (`hidden`, { fleet, text }), each a link to its page with the reply's first line. Picking a setting keeps the menu open.
export function ShowMenu({ hidden }) {
  const items = [
    [hideNeedless, hideNeedless.use(), 'Hide progress updates', "Shows only what needs you now, results, answers, corrections and people's replies."],
    [onlyNew, onlyNew.use(), 'Overlord: only what’s new', 'What it said since you last cleared its entry.'],
  ];
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="show-menu text-muted-foreground" title="Choose what's left out">
          <SlidersHorizontal />{hidden.length ? `${hidden.length} hidden` : 'Filter'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        {items.map(([choice, value, label, about]) => (
          <DropdownMenuCheckboxItem key={label} checked={value === 'on'} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => choice.set(on ? 'on' : 'off')}>
            <span className="grid gap-0.5">
              {label}
              <span className="text-xs text-muted-foreground">{about}</span>
            </span>
          </DropdownMenuCheckboxItem>
        ))}
        {hidden.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">Hidden now</DropdownMenuLabel>
            {hidden.map(({ fleet, text }) => (
              <DropdownMenuItem key={fleet.id} asChild>
                <a href={`#/fleet/${fleet.id}`}>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate">{!fleet.overlord && <span className="text-muted-foreground">#{fleet.priority} </span>}{fleetName(fleet)}</span>
                    <span className="hidden-line truncate text-xs text-muted-foreground">{firstLine(text)}</span>
                  </span>
                </a>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
