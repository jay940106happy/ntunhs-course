import io
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

from app import core


class SessionPolicyTests(unittest.TestCase):
    def test_reset_mail_without_smtp_keeps_address_and_link_private(self):
        address = "test@example.invalid"
        link = "https://example.invalid/reset-password#sample"
        stream = io.StringIO()
        with (
            patch.dict(core.os.environ, {"SMTP_HOST": ""}),
            redirect_stdout(stream),
            self.assertLogs(core.__name__, level="WARNING") as logs,
        ):
            core.send_reset_mail(address, "Test", link)
        output = stream.getvalue() + str(logs.output)
        for value in (address, link, "sample"):
            self.assertNotIn(value, output)

    def test_missing_session_denied_before_database_access(self):
        with self.assertRaises(core.ApiError) as caught:
            core.current_user(None, None)
        self.assertEqual(caught.exception.body["error"]["code"], "NOT_LOGGED_IN")

    def test_student_cannot_use_admin_dependency(self):
        with self.assertRaises(core.ApiError) as caught:
            core.require("ADMIN", "admin")({"role": "STUDENT"})
        self.assertEqual(caught.exception.body["error"]["code"], "FORBIDDEN")
