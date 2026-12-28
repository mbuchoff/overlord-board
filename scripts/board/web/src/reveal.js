// Bring a fleet's row in the table into view and mark it for a moment.
export function flash(group) {
  group.scrollIntoView({ behavior: 'smooth', block: 'center' });
  group.classList.remove('flash');
  void group.offsetWidth;
  group.classList.add('flash');
  setTimeout(() => group.classList.remove('flash'), 1800);
}

// Once the agent at `address` shows in the table, bring its fleet's row into
// view: a fleet just started takes a few seconds to reach the board.
export function revealAgent(address, waitMs = 20_000) {
  const started = Date.now();
  const look = () => {
    const row = document.querySelector(`tr[data-address="${CSS.escape(address)}"]`);
    if (row) flash(row.closest('tbody.fleet-group'));
    else if (Date.now() - started < waitMs) setTimeout(look, 500);
  };
  look();
}
