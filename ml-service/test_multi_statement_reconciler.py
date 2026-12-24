import unittest

from multi_statement_reconciler import parse_date, reconcile_client_multi_accounts


def build_audits(credit_date, credit_amount=1000.0, debit_date="2026-12-01T10:00:00Z"):
    return [
        {
            "bank_provider": "Bank A",
            "account_number": "A1",
            "total_inflow": 0.0,
            "total_outflow": 1000.0,
            "transactions": [
                {
                    "date": debit_date,
                    "description": "Transfer out",
                    "debit": 1000.0,
                    "credit": 0.0,
                    "balance": 0.0,
                }
            ],
        },
        {
            "bank_provider": "Bank B",
            "account_number": "B1",
            "total_inflow": credit_amount,
            "total_outflow": 0.0,
            "transactions": [
                {
                    "date": credit_date,
                    "description": "Transfer in",
                    "debit": 0.0,
                    "credit": credit_amount,
                    "balance": credit_amount,
                }
            ],
        },
    ]


class MultiStatementReconcilerTests(unittest.TestCase):
    def test_matches_exact_amount_within_24_hours(self):
        transactions, summary = reconcile_client_multi_accounts(
            build_audits("2026-12-02T10:00:00Z")
        )

        self.assertEqual(summary["matched_internal_transfers_count"], 1)
        self.assertEqual(summary["total_internal_fund_flow"], 1000.0)
        self.assertEqual(summary["matching_diagnostics"]["time_window_hours"], 24)
        self.assertTrue(all(tx["is_internal_transfer"] for tx in transactions))

    def test_does_not_match_exact_amount_after_24_hours(self):
        _, summary = reconcile_client_multi_accounts(
            build_audits("2026-12-02T11:00:00Z")
        )

        self.assertEqual(summary["matched_internal_transfers_count"], 0)

    def test_matches_numeric_strings_with_commas(self):
        audits = build_audits("2026-12-01T10:05:00Z")
        audits[0]["transactions"][0]["debit"] = "1,000.00"
        audits[1]["transactions"][0]["credit"] = "1,000.00"

        _, summary = reconcile_client_multi_accounts(audits)

        self.assertEqual(summary["matched_internal_transfers_count"], 1)

    def test_does_not_match_amount_with_fee_difference(self):
        _, summary = reconcile_client_multi_accounts(
            build_audits("2026-12-01T10:05:00Z", credit_amount=990.0)
        )

        self.assertEqual(summary["matched_internal_transfers_count"], 0)

    def test_parses_iso_timestamps_with_timezone(self):
        parsed = parse_date("2026-12-01T13:00:00+03:00")

        self.assertEqual(parsed.isoformat(), "2026-12-01T10:00:00")
