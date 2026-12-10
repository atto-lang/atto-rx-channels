"""Conditional progress and conservation checks on the finite host model."""
from collections import deque
import unittest

from credit_gate_model import ACTIONS, State, step


def reachable(capacity):
    seen = {State()}
    queue = deque(seen)
    while queue:
        state = queue.popleft()
        for action in ACTIONS:
            after, _ = step(state, action, capacity)
            if after not in seen:
                seen.add(after)
                queue.append(after)
    return seen


class CreditProgress(unittest.TestCase):
    def test_conservation(self):
        total = 0
        for capacity in (0, 1, 2):
            for s in reachable(capacity):
                total += 1
                self.assertFalse(s.credit and s.writer)
                self.assertFalse(s.credit and s.committed)
                if not s.cancelled and s.requested:
                    self.assertTrue(s.credit or s.writer)
                if s.terminal:
                    self.assertFalse(s.requested or s.credit or s.pull or s.writer or s.committed)
                if s.writer in ('complete', 'error'):
                    self.assertTrue(s.producer_closed)
        self.assertEqual(total, 90)

    def test_cancel_and_committed_frame_can_settle(self):
        cancellations = deliveries = 0
        for capacity in (0, 1, 2):
            for s in reachable(capacity):
                if not s.requested or not (s.cancelled or s.committed):
                    continue
                expected = 'cancelled' if s.cancelled else s.writer
                if s.cancelled:
                    cancellations += 1
                else:
                    deliveries += 1
                if not s.pull:
                    s, event = step(s, 'pull', capacity)
                    self.assertEqual(event, 'accept')
                after, event = step(s, 'deliver', capacity)
                self.assertEqual(event, expected)
                self.assertFalse(after.requested or after.pull or after.credit or after.writer or after.committed)
        self.assertGreater(cancellations, 0)
        self.assertGreater(deliveries, 0)
        print(f'conditional progress witnesses: cancellation={cancellations}, committed={deliveries}')

    def test_terminal_cannot_reopen_demand_or_publication(self):
        total = 0
        for capacity in (0, 1, 2):
            for s in reachable(capacity):
                if not s.terminal:
                    continue
                for action in ('request', 'next', 'complete', 'error', 'pull', 'commit', 'deliver', 'cancel'):
                    after, event = step(s, action, capacity)
                    self.assertEqual((after, event), (s, 'reject'))
                    total += 1
        self.assertGreater(total, 0)
        print(f'terminal rejection checks: {total}')


if __name__ == '__main__':
    unittest.main()
