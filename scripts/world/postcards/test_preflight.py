import unittest

from preflight import classify, eligible_view


class PostcardsPreflightTests(unittest.TestCase):
    def setUp(self):
        self.ground = "xl_gro_nm"
        p = dict(xy_m=[1, 2], z_m=3, heading_deg=0,
                 cube_rdf_to_enu=[[1, 0, 0], [0, 0, 1], [0, -1, 0]])
        self.docs = {
            "ground": {"scenes": {self.ground: dict(p, pose_status="supported_pose",
                                                    visual_binding=f"ground-visual.json#{self.ground}")}},
            "ground-visual": {"scenes": {self.ground: dict(p, status="supported_pose",
                                                           scene=self.ground, input_sha256="f" * 64)}},
            "views": {"views": {self.ground: dict(
                view_status="framed", ath=22, atv=4, frustum=dict(width=960, height=540, vfov=65),
                features=["斑马线外端"], faces_sha256={f: "1" * 64 for f in "frblud"})}},
            "aerial": {"scenes": {"xl_air_dssd": {"status": "estimated"}}},
        }

    def state(self, scene=None):
        return classify(scene or self.ground, self.docs)[2]

    def test_exact_ground_review_inputs_only_prepare_capture(self):
        self.assertEqual(self.state(), "capture-preflight-ready")

    def test_supported_ground_without_reviewed_crop_is_pending(self):
        self.docs["views"]["views"].clear()
        self.assertEqual(self.state(), "producer-framing-pending")

    def test_diagnostic_pose_cannot_qualify(self):
        self.docs["ground"]["scenes"][self.ground]["pose_status"] = "visual_diagnostic"
        self.assertEqual(self.state(), "supported-ground-pose-pending")

    def test_different_pose_is_not_resolved_locally(self):
        self.docs["ground-visual"]["scenes"][self.ground]["z_m"] = 13
        self.assertEqual(self.state(), "pose-source-disagrees")

    def test_references_pin_every_face_and_reasonable_frustum(self):
        intent = self.docs["views"]["views"][self.ground]
        self.assertTrue(eligible_view(intent))
        del intent["faces_sha256"]["d"]
        self.assertFalse(eligible_view(intent))
        self.assertEqual(self.state(), "producer-framing-pending")

    def test_aerial_estimate_is_not_a_signed_camera(self):
        self.assertEqual(self.state("xl_air_dssd"), "aerial-matched-proof-pending")


if __name__ == "__main__":
    unittest.main()
