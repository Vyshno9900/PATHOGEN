import unittest

from fastapi import HTTPException

from python_backend.app import bearer_token_from_header, sanitize_auth_activity


class AuthActivitySanitizationTests(unittest.TestCase):
    def test_bearer_token_requires_a_nonempty_token(self):
        for authorization in (None, "", "Basic token", "Bearer "):
            with self.subTest(authorization=authorization):
                with self.assertRaises(HTTPException) as raised:
                    bearer_token_from_header(authorization)
                self.assertEqual(raised.exception.status_code, 401)

    def test_bearer_token_is_extracted(self):
        self.assertEqual(bearer_token_from_header("Bearer access-token"), "access-token")

    def test_only_safe_auth_event_fields_are_returned(self):
        payload = {
            "data": {
                "record": {
                    "id": "event-id",
                    "user_id": "user-id",
                    "event_type": "user_updated_password",
                    "created_at": "2026-12-10T00:00:00Z",
                    "email": "private@example.test",
                    "encrypted_password": "must-not-be-sent",
                }
            }
        }

        self.assertEqual(
            sanitize_auth_activity(payload),
            {
                "id": "event-id",
                "user_id": "user-id",
                "event_type": "user_updated_password",
                "created_at": "2026-12-10T00:00:00Z",
            },
        )

    def test_ignores_unknown_events_and_non_insert_payloads(self):
        self.assertIsNone(sanitize_auth_activity({"data": {"record": {"event_type": "login"}}}))
        self.assertIsNone(sanitize_auth_activity({"data": {"record": None}}))

    def test_rejects_malformed_supported_events(self):
        with self.assertRaisesRegex(ValueError, "missing required fields"):
            sanitize_auth_activity({"data": {"record": {"event_type": "user_signedup"}}})


if __name__ == "__main__":
    unittest.main()
