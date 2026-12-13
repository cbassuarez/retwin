"""Offline synthetic checks. Run python3 training/test_survey_validation.py."""
import json
from pathlib import Path
import runpy
import unittest

import numpy as np

from survey_validation import pair_summary, validated_fit

survey = runpy.run_path(str(Path(__file__).with_name('phone-survey.py')))
helpers = tuple(survey[k] for k in ('rotation', 'center', 'tangent_planes'))


def room(seed, symmetric=False):
    rng = np.random.default_rng(seed)
    x, y, z = rng.uniform([-2, -1.5, .8], [2, 1.5, 3], (350, 3)).T
    surfaces = [np.column_stack((x, y, 0*z+3)), np.column_stack((0*x+2, y, z)),
                np.column_stack((x, 0*y+1.5, z))]
    half = np.vstack(surfaces)
    walls = np.vstack((half, half*[-1, -1, 1]))
    if symmetric:
        return walls
    return np.vstack((walls, np.column_stack((x/2+.5, 0*y+.6, z)),
                      np.column_stack((0*x-.9, y/2-.5, z))))


class UpperFit(unittest.TestCase):
    def test_distinct_pose(self):
        yaw, offset = .72, np.array([101., -38., 2.])
        phone, holdout = [(room(seed) - offset) @ helpers[0](-yaw) for seed in (1, 2)]
        truth = np.vstack([room(i) for i in range(3, 8)])
        angle, shift, diagnostics = validated_fit(phone, holdout, truth, *helpers)
        json.dumps(diagnostics, allow_nan=False)
        np.testing.assert_allclose(phone @ helpers[0](angle) + shift, room(1), atol=.01)
        self.assertGreater(diagnostics['holdoutMatchedFraction'], .9)

    def test_trial_uses_upper_surface_direction(self):
        x, y = np.meshgrid(np.linspace(0, 4, 80), np.linspace(0, 5, 100))
        z = 2.5 - .01*x - .04*y
        points = np.column_stack((x.ravel(), y.ravel(), z.ravel()))
        basis, stats = survey['survey_axis'](points)
        self.assertLess(np.ptp((points @ basis)[:, 2]), 1e-8)
        self.assertAlmostEqual(np.linalg.det(basis), 1.)
        self.assertGreater(stats['tiltDeg'], 2.)
        with self.assertRaisesRegex(ValueError, 'Insufficient'):
            survey['survey_axis'](points[:, [0, 2, 1]])

    def test_symmetric_room(self):
        with self.assertRaisesRegex(ValueError, 'Ambiguous'):
            validated_fit(room(1, True), room(2, True), room(3, True), *helpers)

    def test_rank_deficient(self):
        sheet = room(1)[:350]  # a single horizontal ceiling
        with self.assertRaisesRegex(ValueError, 'rank'):
            validated_fit(sheet, sheet, sheet, *helpers)

    def test_holdout_without_overlap(self):
        with self.assertRaisesRegex(ValueError, 'Insufficient upper matches'):
            validated_fit(room(1), room(2) + 100, room(3), *helpers)


class SectionFlags(unittest.TestCase):
    def test_partial_gap_and_reversed_edge(self):
        lines = [np.array([[0., 0.], [0., 4.], [3., 4.], [3., 0.]])]
        flags = dict(measured=[[0, 2]], localized=[[[0, .2, .3], [2, .2, .3]]])
        for station, expected in [(1., [True, False]), (2., [False, False]), (3., [False, True])]:
            ends, result = survey['phone_ends'](lines, 0, station, flags)
            self.assertEqual(ends, [0., 3.])
            self.assertEqual(result['measured'], [True, True])
            self.assertEqual(result['localized'], expected)


class Rises(unittest.TestCase):
    def test_count_each_supported_pair_once(self):
        # Signed rises differ by 2, 8 and 10 mm. The unsupported site adds
        # three eligible pairs but contributes no guessed height.
        cells = [dict(row=0, col=2*i, phoneMm=p, surveyMm=s) for i, (p, s) in
                 enumerate([(11, -91), (9, -91), (17, -93), (12, None)])]
        summary = pair_summary(cells, .5, .00635)
        self.assertEqual(summary, dict(eligible=6, matched=3, unmatched=3, within=1,
                                       outside=2, medianMm=8., p95Mm=9.8, maxMm=10.))
        self.assertEqual(pair_summary(cells[::-1], .5, .00635), summary)

    def test_minimum_separation_and_limit(self):
        cells = [dict(row=0, col=0, phoneMm=0, surveyMm=0),
                 dict(row=0, col=1, phoneMm=6.35, surveyMm=0)]
        self.assertEqual(pair_summary(cells, 1., .00635)['eligible'], 0)
        cells[1]['col'] = 3
        self.assertEqual(pair_summary(cells, .25, .00635)['eligible'], 0)
        cells[1]['row'] = 4
        self.assertEqual(pair_summary(cells, .25, .00635)['within'], 1)
        cells[1]['surveyMm'] = None
        self.assertEqual(pair_summary(cells, .25, .00635),
                         dict(eligible=1, matched=0, unmatched=1, within=0,
                              outside=0, medianMm=None, p95Mm=None, maxMm=None))


if __name__ == '__main__':
    unittest.main()
