"""Synthetic tests for the local survey bake. No flight data needed."""
import unittest
from unittest.mock import patch

import numpy as np

from lp.skraafoto import camera_matrix
from lp.survey_ground import refine
from lp.survey_objects import fit_roofs, stereo, window_grid


class SurveyTest(unittest.TestCase):
    def test_principal_offset_and_pixel_directions(self):
        lens = dict(focal_length=100, pixel_spacing=[.005, .005],
                    principal_point_offset=[6.68, 0], sensor_array_dimensions=[14000, 10000])
        m = camera_matrix(lens, np.eye(3))
        pixel = m @ np.array([1., 1., -2000.])
        np.testing.assert_allclose(pixel[:2]/pixel[2], [8346, 4990])

    def test_stereo_requires_two_witnesses(self):
        class Photo:
            def __init__(self, direction, offset):
                self.camera = self
                self.direction = direction
                self.offset = offset

            def sample(self, points):
                dy = np.abs(points[:, 0, 1:2] - self.offset)
                tone = np.arange(25).reshape(1, -1)*8 + 10
                if self.direction == 'nadir':
                    return tone
                return np.where(dy < .01, tone, 80)

        patch_points = np.zeros((1, 25, 3), 'f')
        offsets = np.arange(-3, 4)*.1
        views = [Photo('nadir', 0), Photo('east', .2), Photo('south', -.2)]
        self.assertEqual(stereo(views, patch_points, offsets, .4)[0], 0)
        views.append(Photo('west', .2))
        self.assertAlmostEqual(stereo(views, patch_points, offsets, .4)[0], .2)

    def test_surveyed_roof_stays_attached(self):
        roof = np.array([[-3, 3, 3], [3, 3, 3], [3, 3, -3], [-3, 3, -3]])
        base = roof.copy()
        base[:, 1] = 0
        data = dict(bFirstSurf=[0], bSurfCount=[2], sKind=[2, 0], sFirstRing=[0, 1],
                    sRingCount=[1, 1], rFirstVert=[0, 4], rCount=[4, 4],
                    v=np.concatenate([roof, base]).astype('i2')*50,
                    bEave=[3.], bRidge=[3.], cOwner=np.array([0]), cTop=np.array([0., 4., 0.]),
                    dOwner=np.array([0]), dAt=np.array([1., 0., 2., .3, .35, .9]))
        with patch('lp.survey_objects.stereo', return_value=np.full(5, .2)):
            self.assertEqual(fit_roofs(type('Block', (), {'views': []}), data, [0], [np.zeros(3)]), 1)
        np.testing.assert_array_equal(data['v'][:, 1], [160]*4+[0]*4)
        self.assertAlmostEqual(data['cTop'][1], 4.2)
        np.testing.assert_allclose(data['dAt'][-2:], [.35, .9])

    def test_native_ortho_in_mixed_tiles(self):
        def native(z, x, y):
            if (z, x, y) == (18, 8, 7):
                return np.full((512, 512, 3), 110, 'u1')
            if (z, x, y) == (19, 17, 14):
                return np.full((512, 512, 3), 145, 'u1')
            return None

        image = np.full((1024, 1024, 3), 75, 'u1')
        with patch('lp.survey_ground.native', side_effect=native):
            refine(image, 8, 7)
        self.assertEqual(image[0, 0, 0], 110)
        self.assertEqual(image[0, -1, 0], 145)
        self.assertEqual(image[-1, -1, 0], 110)

    def test_windows_require_visibility_and_regular_spacing(self):
        wall = np.full((32, 90), 190, 'u1')
        for x in [15, 45, 75]:
            wall[10:22, x-5:x+5] = 70
        mask = np.ones_like(wall)
        args = (3, [.1, .1])
        np.testing.assert_allclose(window_grid(wall, mask, *args), [3, 3, 0], atol=.06)
        self.assertIsNone(window_grid(wall, mask*0, *args))
        wall[:, 40:50] = 190
        wall[10:22, 32:42] = 70
        self.assertIsNone(window_grid(wall, mask, *args))


if __name__ == '__main__':
    unittest.main()
