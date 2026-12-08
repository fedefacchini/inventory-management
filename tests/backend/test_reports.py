"""
Tests for reports API endpoints.
"""
import pytest


class TestReportsEndpoints:
    """Test suite for quarterly and monthly-trend report endpoints."""

    def test_get_quarterly_reports(self, client):
        """Test getting quarterly reports without filters."""
        response = client.get("/api/reports/quarterly")
        assert response.status_code == 200

        data = response.json()
        assert isinstance(data, list)
        assert len(data) > 0

        for q in data:
            for field in ["quarter", "total_orders", "total_revenue",
                          "delivered_orders", "avg_order_value", "fulfillment_rate"]:
                assert field in q
            assert isinstance(q["total_orders"], int)
            assert isinstance(q["total_revenue"], (int, float))
            assert 0 <= q["fulfillment_rate"] <= 100

    def test_quarterly_reports_sorted(self, client):
        """Test that quarters are returned in chronological order."""
        data = client.get("/api/reports/quarterly").json()
        quarters = [q["quarter"] for q in data]
        assert quarters == sorted(quarters)

    def test_quarterly_avg_order_value_calculation(self, client):
        """Test that avg order value equals revenue / orders."""
        data = client.get("/api/reports/quarterly").json()
        for q in data:
            expected = q["total_revenue"] / q["total_orders"]
            assert abs(q["avg_order_value"] - expected) < 0.01

    def test_get_monthly_trends(self, client):
        """Test getting monthly trends without filters."""
        response = client.get("/api/reports/monthly-trends")
        assert response.status_code == 200

        data = response.json()
        assert isinstance(data, list)
        assert len(data) > 0

        months = [m["month"] for m in data]
        assert months == sorted(months)
        for m in data:
            for field in ["month", "order_count", "revenue", "delivered_count"]:
                assert field in m
            assert len(m["month"]) == 7  # YYYY-MM
            assert m["delivered_count"] <= m["order_count"]

    def test_monthly_trends_match_orders(self, client):
        """Test that monthly totals match the raw orders endpoint."""
        orders = client.get("/api/orders").json()
        trends = client.get("/api/reports/monthly-trends").json()

        assert sum(m["order_count"] for m in trends) == len(orders)
        total_revenue = sum(o["total_value"] for o in orders)
        assert abs(sum(m["revenue"] for m in trends) - total_revenue) < 1

    def test_quarterly_matches_monthly(self, client):
        """Test that quarterly totals equal the sum of monthly totals."""
        quarterly = client.get("/api/reports/quarterly").json()
        monthly = client.get("/api/reports/monthly-trends").json()
        assert sum(q["total_orders"] for q in quarterly) == sum(m["order_count"] for m in monthly)

    @pytest.mark.parametrize("endpoint", ["/api/reports/quarterly", "/api/reports/monthly-trends"])
    @pytest.mark.parametrize("query", [
        "warehouse=Tokyo",
        "category=Sensors",
        "status=Delivered",
        "month=Q2-2025",
        "warehouse=San Francisco&category=Power Supplies&status=Delivered",
    ])
    def test_report_filters_match_orders(self, client, endpoint, query):
        """Test that report filters produce the same order set as /api/orders."""
        orders = client.get(f"/api/orders?{query}").json()
        response = client.get(f"{endpoint}?{query}")
        assert response.status_code == 200

        data = response.json()
        count_field = "total_orders" if "quarterly" in endpoint else "order_count"
        assert sum(row[count_field] for row in data) == len(orders)

    def test_quarterly_filtered_by_quarter(self, client):
        """Test that a quarter filter returns only that quarter."""
        data = client.get("/api/reports/quarterly?month=Q3-2025").json()
        assert [q["quarter"] for q in data] == ["Q3-2025"]

    def test_monthly_filtered_by_month(self, client):
        """Test that a single-month filter returns only that month."""
        data = client.get("/api/reports/monthly-trends?month=2025-03").json()
        assert [m["month"] for m in data] == ["2025-03"]

    def test_status_filter_fulfillment_rate(self, client):
        """Test that filtering to Delivered gives 100% fulfillment."""
        data = client.get("/api/reports/quarterly?status=Delivered").json()
        for q in data:
            assert q["fulfillment_rate"] == 100.0

    def test_reports_filters_with_all_value(self, client):
        """Test that 'all' filter values behave like no filter."""
        unfiltered = client.get("/api/reports/monthly-trends").json()
        filtered = client.get(
            "/api/reports/monthly-trends?warehouse=all&category=all&status=all&month=all"
        ).json()
        assert unfiltered == filtered

    def test_reports_no_matches_returns_empty(self, client):
        """Test that filters matching nothing return an empty list."""
        for endpoint in ["/api/reports/quarterly", "/api/reports/monthly-trends"]:
            response = client.get(f"{endpoint}?warehouse=Nowhere")
            assert response.status_code == 200
            assert response.json() == []
