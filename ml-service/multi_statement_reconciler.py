# ml-service/multi_statement_reconciler.py
from datetime import datetime, timezone
from typing import List, Dict, Any, Tuple


def parse_date(date_str: str) -> datetime:
    if not date_str:
        return datetime(1970, 1, 1)

    cleaned = date_str.strip().split("\n")[0]

    try:
        parsed = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
        return parsed
    except ValueError:
        pass

    formats = [
        "%d-%b-%y %H:%M:%S",
        "%d-%b-%y %H:%M",
        "%d-%b-%Y %H:%M:%S",
        "%d-%b-%Y %H:%M",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%Y %H:%M",
        "%d-%m-%Y %H:%M:%S",
        "%d-%m-%Y %H:%M",
        "%b %d, %Y %H:%M:%S",
        "%b %d, %Y %H:%M",
        "%d %b %Y %H:%M:%S",
        "%d %b %Y %H:%M",
        "%d-%b-%y",    # 28-Apr-26 (Fidelity)
        "%d-%b-%Y",   # 28-Apr-2026
        "%Y-%m-%d",   # 2026-04-28 (Union Bank)
        "%d/%m/%Y",   # 28/04/2026
        "%d/%m/%y",
        "%d-%m-%Y",   # 28-04-2026
        "%d-%m-%y",
        "%d.%m.%Y",
        "%d.%m.%y",
        "%b %d, %Y",  # Apr 28, 2026
        "%d %b %Y",   # 28 Apr 2026
        "%Y/%m/%d",
        "%d %b %y",
        "%d %B %Y",
    ]

    for fmt in formats:
        try:
            return datetime.strptime(cleaned, fmt)
        except ValueError:
            pass
    return datetime(1970, 1, 1)


def reconcile_client_multi_accounts(
    audits: List[Dict[str, Any]],
    time_window_hours: int = 24,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """
    Identifies and links internal transfers between different bank statements
    belonging to the same client, and deducts circular movements from gross inflow.
    """
    all_transactions: List[Dict[str, Any]] = []

    for account_idx, audit in enumerate(audits):
        b_name = audit.get("bank_provider", f"Account_{account_idx + 1}")
        acc_num = audit.get("account_number", "")

        for tx in audit.get("transactions", []):
            tx_copy = dict(tx)
            tx_copy["account_idx"] = account_idx
            tx_copy["bank_name"] = b_name
            tx_copy["account_number"] = acc_num
            tx_copy["parsed_date"] = parse_date(str(tx.get("date", "")))
            tx_copy["is_internal_transfer"] = False
            tx_copy["transfer_details"] = None
            all_transactions.append(tx_copy)

    # Sort all transactions chronologically across all accounts
    all_transactions.sort(key=lambda x: x["parsed_date"])

    matched_pairs: List[Dict[str, Any]] = []
    total_internal_fund_flow = 0.0
    debit_count = 0
    credit_count = 0
    exact_cross_account_amount_pairs = 0
    within_window_exact_pairs = 0

    def to_number(value: Any) -> float:
        if isinstance(value, str):
            value = value.replace(",", "").strip()
        try:
            return float(value)
        except (TypeError, ValueError):
            return 0.0

    # Match Outflow from Bank A with Inflow in Bank B
    for debit_tx in all_transactions:
        debit_amt = to_number(debit_tx.get("debit", 0.0))
        if debit_amt <= 0 or debit_tx["is_internal_transfer"]:
            continue
        debit_count += 1

        for credit_tx in all_transactions:
            credit_amt = to_number(credit_tx.get("credit", 0.0))
            if credit_amt <= 0 or credit_tx["is_internal_transfer"]:
                continue
            credit_count += 1
            if debit_tx["account_idx"] == credit_tx["account_idx"]:
                continue

            amounts_match = round(debit_amt, 2) == round(credit_amt, 2)
            if amounts_match:
                exact_cross_account_amount_pairs += 1
            dates_valid = (
                debit_tx["parsed_date"].year > 1970
                and credit_tx["parsed_date"].year > 1970
            )
            time_diff_hours = (
                abs((credit_tx["parsed_date"] - debit_tx["parsed_date"]).total_seconds()) / 3600.0
                if dates_valid
                else 0.0
            )
            if amounts_match and dates_valid and time_diff_hours <= time_window_hours:
                within_window_exact_pairs += 1

            is_matched = (
                dates_valid
                and time_diff_hours <= time_window_hours
                and amounts_match
            )

            if is_matched:
                debit_tx["is_internal_transfer"] = True
                credit_tx["is_internal_transfer"] = True

                source_bank = debit_tx["bank_name"]
                dest_bank = credit_tx["bank_name"]
                source_desc = debit_tx.get("description", "")
                dest_desc = credit_tx.get("description", "")

                flag_msg = (
                    f"INTERNAL FUND MOVEMENT: ₦{debit_amt:,.2f} moved from "
                    f"{source_bank} to {dest_bank} (Outflow: {debit_tx['date']}, Inflow: {credit_tx['date']})"
                )
                debit_tx["transfer_details"] = flag_msg
                credit_tx["transfer_details"] = flag_msg

                matched_pairs.append({
                    "date": debit_tx["date"],
                    "source_date": debit_tx["date"],
                    "destination_date": credit_tx["date"],
                    "amount": debit_amt,
                    "source_bank": source_bank,
                    "source_acc": debit_tx.get("account_number", ""),
                    "source_desc": source_desc,
                    "destination_bank": dest_bank,
                    "dest_acc": credit_tx.get("account_number", ""),
                    "destination_desc": dest_desc,
                    "description": flag_msg,
                })

                total_internal_fund_flow += debit_amt
                break

    total_gross_inflow = sum(float(a.get("total_inflow", 0.0)) for a in audits)
    total_gross_outflow = sum(float(a.get("total_outflow", 0.0)) for a in audits)
    true_operating_revenue = max(0.0, total_gross_inflow - total_internal_fund_flow)

    flow_summary = {
        "matched_internal_transfers_count": len(matched_pairs),
        "total_internal_fund_flow": round(total_internal_fund_flow, 2),
        "total_gross_inflow": round(total_gross_inflow, 2),
        "total_gross_outflow": round(total_gross_outflow, 2),
        "true_operational_revenue": round(true_operating_revenue, 2),
        "circular_turnover_percentage": round(
            (total_internal_fund_flow / max(1.0, total_gross_inflow)) * 100, 2
        ),
        "detected_internal_movements": matched_pairs,
        "matching_diagnostics": {
            "time_window_hours": time_window_hours,
            "debit_transactions": debit_count,
            "credit_transactions": credit_count,
            "exact_cross_account_amount_pairs": exact_cross_account_amount_pairs,
            "within_window_exact_pairs": within_window_exact_pairs,
        },
    }

    return all_transactions, flow_summary