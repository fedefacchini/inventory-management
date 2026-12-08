"""
Tests for restocking API endpoints (demand cost data and restock orders).
"""
from datetime import datetime

import pytest

import main


@pytest.fixture(autouse=True)
def reset_restock_orders():
    """Clear in-memory restock orders so tests stay independent."""
    main.restock_orders.clear()
    yield
    main.restock_orders.clear()


class TestDemandCostFields:
    """Test suite for restocking fields on demand forecasts."""

    def test_demand_forecast_cost_fields(self, client):
        """Test that every forecast has unit_cost and lead_time_days."""
        response = client.get("/api/demand")
        assert response.status_code == 200

        data = response.json()
        assert len(data) > 0

        for forecast in data:
            assert isinstance(forecast["unit_cost"], (int, float))
            assert isinstance(forecast["lead_time_days"], int)
            assert forecast["unit_cost"] > 0
            assert forecast["lead_time_days"] > 0


class TestRestockOrdersEndpoints:
    """Test suite for restock order endpoints."""

    def test_get_restock_orders_empty(self, client):
        """Test that no restock orders exist initially."""
        response = client.get("/api/restock-orders")
        assert response.status_code == 200
        assert response.json() == []

    def test_create_restock_order(self, client):
        """Test creating a valid restock order."""
        payload = {
            "items": [
                {"sku": "WDG-001", "quantity": 150},
                {"sku": "GSK-203", "quantity": 100},
            ],
            "budget": 10000,
        }
        response = client.post("/api/restock-orders", json=payload)
        assert response.status_code == 201

        order = response.json()
        assert order["order_number"].startswith("RST-")
        assert order["status"] == "Submitted"
        assert order["budget"] == 10000
        assert len(order["items"]) == 2

        for item in order["items"]:
            assert "name" in item
            assert "unit_cost" in item
            assert "line_total" in item
            assert "lead_time_days" in item

    def test_restock_order_total_calculation(self, client):
        """Test that totals are computed from server-side unit costs."""
        forecasts = {f["item_sku"]: f for f in client.get("/api/demand").json()}
        payload = {
            "items": [
                {"sku": "WDG-001", "quantity": 10},
                {"sku": "MTR-304", "quantity": 2},
            ],
            "budget": 100000,
        }
        order = client.post("/api/restock-orders", json=payload).json()

        expected = (
            10 * forecasts["WDG-001"]["unit_cost"]
            + 2 * forecasts["MTR-304"]["unit_cost"]
        )
        assert abs(order["total_cost"] - expected) < 0.01

        for item in order["items"]:
            assert abs(item["line_total"] - item["quantity"] * item["unit_cost"]) < 0.01

    def test_restock_order_lead_time_is_max(self, client):
        """Test that order lead time is the longest item lead time."""
        forecasts = {f["item_sku"]: f for f in client.get("/api/demand").json()}
        skus = ["GSK-203", "CTL-330", "WDG-001"]
        payload = {"items": [{"sku": s, "quantity": 1} for s in skus], "budget": 1000}
        order = client.post("/api/restock-orders", json=payload).json()

        expected_lead = max(forecasts[s]["lead_time_days"] for s in skus)
        assert order["lead_time_days"] == expected_lead

        submitted = datetime.fromisoformat(order["submitted_date"])
        expected_delivery = datetime.fromisoformat(order["expected_delivery"])
        assert (expected_delivery - submitted).days == expected_lead

    def test_restock_order_appears_in_list(self, client):
        """Test that submitted orders are listed newest first."""
        first = client.post(
            "/api/restock-orders",
            json={"items": [{"sku": "WDG-001", "quantity": 1}], "budget": 100},
        ).json()
        second = client.post(
            "/api/restock-orders",
            json={"items": [{"sku": "GSK-203", "quantity": 1}], "budget": 100},
        ).json()

        response = client.get("/api/restock-orders")
        assert response.status_code == 200

        data = response.json()
        assert [o["id"] for o in data] == [second["id"], first["id"]]
        assert first["order_number"] != second["order_number"]

    def test_restock_order_over_budget(self, client):
        """Test that orders exceeding the budget are rejected."""
        payload = {"items": [{"sku": "MTR-304", "quantity": 100}], "budget": 100}
        response = client.post("/api/restock-orders", json=payload)
        assert response.status_code == 400
        assert "budget" in response.json()["detail"].lower()
        assert client.get("/api/restock-orders").json() == []

    def test_restock_order_unknown_sku(self, client):
        """Test that unknown SKUs are rejected."""
        payload = {"items": [{"sku": "NOPE-999", "quantity": 1}], "budget": 1000}
        response = client.post("/api/restock-orders", json=payload)
        assert response.status_code == 400
        assert "NOPE-999" in response.json()["detail"]

    def test_restock_order_empty_items(self, client):
        """Test that orders with no items are rejected."""
        response = client.post("/api/restock-orders", json={"items": [], "budget": 1000})
        assert response.status_code == 400

    @pytest.mark.parametrize("quantity", [0, -5])
    def test_restock_order_non_positive_quantity(self, client, quantity):
        """Test that zero or negative quantities are rejected."""
        payload = {"items": [{"sku": "WDG-001", "quantity": quantity}], "budget": 1000}
        response = client.post("/api/restock-orders", json=payload)
        assert response.status_code == 400

    def test_restock_order_missing_budget(self, client):
        """Test that a request without a budget fails validation."""
        payload = {"items": [{"sku": "WDG-001", "quantity": 1}]}
        response = client.post("/api/restock-orders", json=payload)
        assert response.status_code == 422
