import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { agoText, kindOf, post, shortFolder } from './format.js';
import { revealAgent } from './reveal.js';

// How many closed fleets show before "Show all".
const FIRST = 5;

// Fleets that closed, however they closed, the latest first. They stay until
// reopened or forgotten. Reopen starts one again at the top, on its
// conversations; Forget drops it from the list, and asks first.
export function RecentlyClosed({ closed, now }) {
  const [all, setAll] = useState(false);
  if (!closed.length) return null;
  const shown = all ? closed : closed.slice(0, FIRST);
  return (
    <Card className="recently-closed gap-3 py-4" aria-labelledby="recently-closed">
      <CardHeader className="px-4">
        <CardTitle id="recently-closed">Recently closed</CardTitle>
        <CardDescription>Reopen brings one back at the top, on the same conversations. Workers and services it had started don't come back.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent [&>th]:h-9 [&>th]:text-xs [&>th]:text-muted-foreground">
              <TableHead className="pl-4">Fleet</TableHead><TableHead>Lead</TableHead><TableHead>Closed</TableHead><TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((fleet) => <ClosedFleet key={fleet.id} fleet={fleet} now={now} />)}
          </TableBody>
        </Table>
        {closed.length > FIRST && (
          <Button size="xs" variant="link" className="ml-2" onClick={() => setAll(!all)}>
            {all ? `Show the latest ${FIRST}` : `Show all ${closed.length}`}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function ClosedFleet({ fleet, now }) {
  const [busy, setBusy] = useState(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  async function act(action) {
    setBusy(action);
    setError(null);
    try {
      const result = await post(`/api/${action}`, { id: fleet.id });
      // The fleet shows at the top of the table once it's up: bring it into view.
      if (action === 'reopen' && result.leads?.[0]) revealAgent(result.leads[0]);
    } catch (e) {
      setError(e.message);
      setBusy(null);
      setAsking(false);
    }
  }
  return (
    <TableRow data-closed={fleet.id}>
      <TableCell className="fleet w-[30%] pl-4 align-top whitespace-normal">
        <span className="name-text font-medium">{fleet.name}</span>
        <span className="block text-xs text-muted-foreground">was #{fleet.priority}</span>
      </TableCell>
      <TableCell className="who align-top whitespace-normal">
        {fleet.leads.map((lead) => (
          <span key={lead.session} className="closed-lead block">
            {kindOf(lead)}{lead.name ? ` · ${lead.name}` : ''}
            <span className="folder block text-xs break-all text-muted-foreground">{shortFolder(lead.cwd)}</span>
          </span>
        ))}
      </TableCell>
      <TableCell className="when align-top text-muted-foreground" title={new Date(fleet.closed_at).toLocaleString()}>{agoText(fleet.closed_at, now)}</TableCell>
      <TableCell className={`closed-actions pr-4 text-right align-top ${error ? 'w-[30%] whitespace-normal' : 'w-px'}`}>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {asking ? (
            <>
              <span className="text-xs whitespace-normal text-muted-foreground">Forget it? It won't be listed to reopen; its conversations stay on disk.</span>
              <Button size="xs" variant="destructive" disabled={Boolean(busy)} onClick={() => act('forget')}>Forget</Button>
              <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => setAsking(false)}>Keep</Button>
            </>
          ) : (
            <>
              <Button size="xs" variant="outline" disabled={Boolean(busy)} onClick={() => act('reopen')}>{busy === 'reopen' ? 'Reopening…' : 'Reopen'}</Button>
              <Button size="xs" variant="ghost" disabled={Boolean(busy)} onClick={() => setAsking(true)}>Forget</Button>
            </>
          )}
        </div>
        {error && <p className="error mt-1 text-left text-xs text-destructive">{error}</p>}
      </TableCell>
    </TableRow>
  );
}
