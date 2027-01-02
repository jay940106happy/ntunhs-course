import unittest

from app.main import app
from app.preselection import draw, judge


class PreselectionLogicTests(unittest.TestCase):
    def test_draw_is_deterministic(self):
        self.assertEqual(draw(12345, "COURSE-001", 80), draw(12345, "COURSE-001", 80))

    def test_draw_stays_within_applicant_range(self):
        for applicants in (1, 2, 10, 100):
            rank = draw(42, "COURSE-002", applicants)
            self.assertGreaterEqual(rank, 1)
            self.assertLessEqual(rank, applicants)

    def test_judge_boundaries(self):
        self.assertEqual(judge(10, 10, 5), "ADMITTED")
        self.assertEqual(judge(11, 10, 5), "WAITLISTED")
        self.assertEqual(judge(16, 10, 5), "REJECTED")


class ApiRouteContractTests(unittest.TestCase):
    def test_student_routes_are_registered(self):
        routes = {(path, method.upper()) for path, operations in app.openapi()["paths"].items()
                  for method in operations}
        expected = {
            ("/api/auth/login", "POST"),
            ("/api/auth/logout", "POST"),
            ("/api/offerings/{offering_id}/waitlist", "GET"),
            ("/api/offerings/{offering_id}/waitlist", "POST"),
            ("/api/offerings/{offering_id}/waitlist", "DELETE"),
            ("/api/me/notifications/read-all", "POST"),
            ("/api/preselections/{term}/items", "POST"),
            ("/api/simulations", "POST"),
        }
        self.assertTrue(expected.issubset(routes), f"Missing routes: {expected - routes}")

    def test_search_filter_contract(self):
        parameters = {item["name"] for item in app.openapi()["paths"]["/api/offerings"]["get"]["parameters"]}
        self.assertTrue({"division", "degree", "grade", "className", "classroom", "seats"}.issubset(parameters))


if __name__ == "__main__":
    unittest.main()
