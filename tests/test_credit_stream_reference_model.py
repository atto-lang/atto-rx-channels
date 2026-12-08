"""Host-only credit-stream contract model; not compiled guest evidence."""
import itertools
import unittest


class Rejected(Exception):
    pass


class CreditStreamModel:
    def __init__(self, capacity):
        if type(capacity) is not int or capacity < 0:
            raise ValueError('capacity')
        self.capacity = capacity
        self.subscribed = False
        self.requested = False
        self.credit = False
        self.frame = None
        self.committed = False
        self.producer_closed = False
        self.cancelled = False
        self.terminal = False
        self.writer_results = []
        self.events = []

    def subscribe(self):
        if self.subscribed:
            return False
        self.subscribed = True
        return True

    def request(self):
        if not self.subscribed or self.requested or self.cancelled or self.terminal:
            return False
        self.requested = self.credit = True
        return True

    def write(self, kind, value=None):
        if self.cancelled or self.producer_closed or self.frame is not None or not self.credit:
            raise Rejected('publication requires unique live demand')
        if kind not in ('next', 'complete', 'error'):
            raise Rejected('invalid event')
        self.credit = False
        self.frame = (kind, value)
        self.producer_closed = kind != 'next'
        if self.capacity:
            self.committed = True
            self.writer_results.append(True)
            return True
        return None

    def read(self):
        if not self.requested:
            raise Rejected('next_signal requires request')
        if self.cancelled:
            event = ('cancelled', None)
        elif self.frame is None:
            return None
        else:
            event = self.frame
            if not self.committed:
                self.writer_results.append(True)
        self.requested = self.credit = self.committed = False
        self.frame = None
        self.events.append(event)
        self.terminal = event[0] != 'next'
        return event

    def cancel(self):
        if self.cancelled or self.terminal:
            return False
        self.cancelled = True
        self.credit = False
        if self.frame is not None and not self.committed:
            self.writer_results.append(False)
        self.frame = None
        self.committed = False
        return True


def canonical_signal(event):
    kind, value = event
    if kind == 'next':
        return ('Ok', ('Some', value))
    if kind == 'complete':
        return ('Ok', None)
    if kind == 'cancelled':
        return ('Err', None)
    if kind == 'error':
        return ('Err', ('Some', value))
    raise Rejected('unknown signal')


class CreditProtocolModelTests(unittest.TestCase):
    def test_signal_shapes(self):
        for event, expected in (
            (('next', None), ('Ok', ('Some', None))),
            (('next', ('Err', 'data')), ('Ok', ('Some', ('Err', 'data')))),
            (('complete', None), ('Ok', None)),
            (('cancelled', None), ('Err', None)),
            (('error', None), ('Err', ('Some', None))),
            (('error', 'boom'), ('Err', ('Some', 'boom'))),
        ):
            self.assertEqual(canonical_signal(event), expected)
        with self.assertRaises(Rejected):
            canonical_signal(('invalid', None))

    def test_no_credit_and_no_second_buffered_publication(self):
        for capacity in (0, 1, 2):
            m = CreditStreamModel(capacity)
            self.assertFalse(m.request())
            self.assertTrue(m.subscribe())
            self.assertFalse(m.subscribe())
            with self.assertRaises(Rejected):
                m.write('next', 1)
            self.assertTrue(m.request())
            self.assertFalse(m.request())
            m.write('next', 42)
            for kind in ('next', 'complete', 'error'):
                with self.assertRaises(Rejected):
                    m.write(kind, 9)
            self.assertEqual(m.read(), ('next', 42))
            self.assertTrue(m.request())
            m.write('complete')
            self.assertEqual(m.read(), ('complete', None))
            self.assertFalse(m.request())
            self.assertFalse(m.cancel())

    def test_rendezvous_and_cancel_pending(self):
        m = CreditStreamModel(0)
        m.subscribe(); m.request()
        self.assertIsNone(m.write('next', 8))
        self.assertEqual(m.writer_results, [])
        self.assertEqual(m.read(), ('next', 8))
        self.assertEqual(m.writer_results, [True])
        m.request(); m.write('next', 9)
        self.assertTrue(m.cancel())
        self.assertEqual(m.writer_results, [True, False])
        self.assertEqual(m.read(), ('cancelled', None))
        self.assertFalse(m.request())

    def test_committed_write_cancellation_preserves_receipt(self):
        m = CreditStreamModel(1)
        m.subscribe(); m.request()
        self.assertTrue(m.write('error', None))
        self.assertTrue(m.cancel())
        self.assertEqual(m.writer_results, [True])
        self.assertEqual(m.read(), ('cancelled', None))
        self.assertFalse(m.cancel())
        with self.assertRaises(Rejected):
            m.write('next', 1)

    def test_invalid_operations_are_atomic(self):
        for capacity in (False, -1, 1.0):
            with self.assertRaises(ValueError):
                CreditStreamModel(capacity)
        m = CreditStreamModel(1)
        m.subscribe(); m.request()
        before = vars(m).copy()
        with self.assertRaises(Rejected):
            m.write('invalid')
        self.assertEqual(vars(m), before)

    def test_exhaustive_short_histories(self):
        actions = ('subscribe', 'request', 'next', 'complete', 'error', 'read', 'cancel')
        histories = transitions = 0
        for capacity in (0, 1, 2):
            for trace in itertools.product(actions, repeat=6):
                m = CreditStreamModel(capacity)
                histories += 1
                for action in trace:
                    before = (m.requested, m.credit, m.frame, m.committed, m.cancelled, m.terminal, tuple(m.writer_results), tuple(m.events))
                    try:
                        if action in ('next', 'complete', 'error'):
                            m.write(action, 17)
                            self.assertTrue(before[0] and before[1] and before[2] is None and not before[4])
                        else:
                            getattr(m, action)()
                    except Rejected:
                        self.assertEqual(before, (m.requested, m.credit, m.frame, m.committed, m.cancelled, m.terminal, tuple(m.writer_results), tuple(m.events)))
                    self.assertFalse(m.credit and m.frame is not None)
                    self.assertFalse(m.committed and (not capacity or m.frame is None))
                    self.assertFalse(m.cancelled and (m.credit or m.frame is not None))
                    self.assertFalse(m.terminal and m.requested)
                    self.assertLessEqual(sum(e[0] != 'next' for e in m.events), 1)
                    if m.terminal:
                        self.assertNotEqual(m.events[-1][0], 'next')
                    transitions += 1
        self.assertEqual(histories, 352947)
        self.assertEqual(transitions, 2117682)
        print(f'histories={histories}, transitions={transitions}')


if __name__ == '__main__':
    unittest.main()
