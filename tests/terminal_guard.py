"""Source-shape guard, not guest execution or proof of race semantics."""
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[1] / 'src' / 'rx.ores'
MARK = 'val Channel<bool> settled = Channel.new<bool>(1);'
CLAIM = 'val bool failed_now = self.claim_failed();'
LOSE = 'if !failed_now; then'


def failure_regions(next_method):
    admission, pull = next_method.split(MARK)
    match_error = pull.split('Err(err) -> {')[1].split('\n        }\n      end')[0]
    catch = pull.split('} catch (err) {')[1].split('} finally {')[0]
    return admission, match_error, catch


def check_failure_regions(next_method):
    admission, match_error, catch = failure_regions(next_method)
    # The admission mutex is already held: calling a terminal claim here
    # would reacquire it. No upstream pull or terminal claim is allowed here.
    for forbidden in ('self.claim_failed()', 'self.claim_finished()', 'self.pull_result()', 'self.dispose_once()'):
        if forbidden in admission:
            raise AssertionError('admission region: ' + forbidden)
    for name, region in (('explicit error', match_error), ('exception', catch)):
        if 'self.claim_finished()' in region:
            raise AssertionError(name + ': failure cannot claim COMPLETE')
        for token in (CLAIM, LOSE, 'return Ok(None);', 'return Err(err);'):
            if region.count(token) != 1:
                raise AssertionError(name + ': missing or duplicate ' + token)
        if not (region.index(CLAIM) < region.index(LOSE) < region.index('return Ok(None);') < region.index('return Err(err);')):
            raise AssertionError(name + ': failure winner order')
        if region.split(LOSE, 1)[1].split('fi', 1)[0].strip() != 'return Ok(None);':
            raise AssertionError(name + ': losing terminal must suppress upstream failure')


class ScopedFailureGuard(unittest.TestCase):
    def test_actual_subscription_source(self):
        text = SOURCE.read_text(encoding='utf-8')
        next_method = text.split('define class Subscription<T> as', 1)[1].split('pub next_result(): Result<Option<T>, Object>', 1)[1].split('pub next(): Option<T>', 1)[0]
        check_failure_regions(next_method)
