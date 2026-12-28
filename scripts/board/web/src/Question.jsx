import { ThumbsUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { LatestMessage } from './LatestMessage.jsx';

// "Got it", a thumbs-up: marks the answer seen and the entry dealt with.
export function GotIt({ onGotIt, size = 'icon-xs', className, disabled }) {
  return (
    <Button variant="outline" size={size} className={cn('got-it rounded-full', className)} aria-label="Got it" title="Got it: mark its answer seen and take it off the list" disabled={disabled} onClick={onGotIt}>
      <ThumbsUp />
    </Button>
  );
}

// An agent's open question, set apart from the rest of what it said.
export function QuestionCallout({ question, from, onGotIt }) {
  return (
    <div className="mb-3 grid gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2">
      <div className="flex items-center justify-between">
        <Badge className="border-transparent bg-warning text-white">Question</Badge>
        <GotIt onGotIt={onGotIt} />
      </div>
      <LatestMessage text={question} from={from} open />
    </div>
  );
}
