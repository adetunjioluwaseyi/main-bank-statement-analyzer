import asyncio
import unittest
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import patch

import main2


class FakeUpload:
    def __init__(self, filename="test.pdf", content=b"pdf bytes"):
        self.filename = filename
        self.content = content

    async def read(self):
        return self.content


def local_ledger(*_args):
    return {
        "bank_provider": "Local Bank",
        "account_name": "Local Name",
        "account_number": "123",
        "opening_balance": 50.0,
        "closing_balance": 70.0,
        "total_inflow": 20.0,
        "total_outflow": 0.0,
        "net_movement": 20.0,
        "transactions": [
            {
                "date": "local-date",
                "description": "Local row",
                "debit": 0.0,
                "credit": 20.0,
                "balance": 70.0,
            }
        ],
    }


def vertex_result():
    return SimpleNamespace(
        forensics=SimpleNamespace(
            status="VERIFIED",
            reasons=[],
            confidence=0.95,
            font_status="consistent",
        ),
        engine_used="GOOGLE_CLOUD_VERTEX_AI",
        bank_provider="Vertex Bank",
        account_name="Vertex Name",
        account_number=None,
        opening_balance=100.0,
        closing_balance=250.0,
        total_debits=None,
        total_credits=None,
        transactions=[
            SimpleNamespace(
                date="2026-12-01",
                description="Vertex row",
                debit=0.0,
                credit=150.0,
                balance=250.0,
            )
        ],
    )


class VertexLedgerMappingTests(unittest.TestCase):
    def analyze(self, vertex_response):
        with ExitStack() as stack:
            stack.enter_context(
                patch.object(main2, "extract_pdf_features", return_value={})
            )
            stack.enter_context(patch.object(
                main2,
                "compute_local_tamper_score",
                return_value=(0.1, "VERIFIED", []),
            ))
            stack.enter_context(
                patch.object(main2, "extract_ledger_from_pdf", side_effect=local_ledger)
            )
            stack.enter_context(patch.object(
                main2,
                "analyze_statement_with_vertex",
                return_value=vertex_response,
            ))
            return asyncio.run(main2.analyze_single_statement(FakeUpload()))

    def test_uses_vertex_ledger_and_fills_missing_metadata_locally(self):
        result = self.analyze(vertex_result())

        self.assertEqual(result["engine"], "GOOGLE_CLOUD_VERTEX_AI")
        self.assertEqual(result["transactions"][0]["description"], "Vertex row")
        self.assertEqual(result["rows"][0][0], "2026-12-01")
        self.assertEqual(result["bank_provider"], "Vertex Bank")
        self.assertEqual(result["account_number"], "123")
        self.assertEqual(result["totalInflow"], 150.0)
        self.assertEqual(result["netMovement"], 150.0)

    def test_uses_local_ledger_when_vertex_fails(self):
        result = self.analyze(None)

        self.assertEqual(result["engine"], "LOCAL_EXTRACTOR")
        self.assertEqual(result["transactions"][0]["description"], "Local row")

    def test_portfolio_uses_vertex_for_each_statement(self):
        with ExitStack() as stack:
            stack.enter_context(
                patch.object(main2, "extract_pdf_features", return_value={})
            )
            stack.enter_context(patch.object(
                main2,
                "compute_local_tamper_score",
                return_value=(0.1, "VERIFIED", []),
            ))
            stack.enter_context(
                patch.object(main2, "extract_ledger_from_pdf", side_effect=local_ledger)
            )
            vertex_mock = stack.enter_context(patch.object(
                main2,
                "analyze_statement_with_vertex",
                side_effect=[vertex_result(), vertex_result()],
            ))

            result = asyncio.run(
                main2.analyze_client_portfolio([
                    FakeUpload("first.pdf", b"first"),
                    FakeUpload("second.pdf", b"second"),
                ])
            )

        self.assertEqual(vertex_mock.call_count, 2)
        statements = result["individual_statements"]
        self.assertEqual(len(statements), 2)
        self.assertTrue(all(stmt["engine"] == "GOOGLE_CLOUD_VERTEX_AI" for stmt in statements))
        self.assertTrue(
            all(stmt["transactions"][0]["description"] == "Vertex row" for stmt in statements)
        )
        self.assertEqual(result["flow_summary"]["total_gross_inflow"], 300.0)
