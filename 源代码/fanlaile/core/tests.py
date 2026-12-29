from datetime import datetime, timedelta

from django.test import Client, TestCase

from .ai_forecast import backtest, errors
from .auth import issue_token
from .models import Dish, Order, OrderItem, Restaurant, User, ShopInterest

API = "/fanlaile/api/"


class FoodAITests(TestCase):
    def setUp(self):
        self.customer, self.owner, other = [
            User.objects.create(username=str(i), phone=str(13900000001+i), role=role)
            for i, role in enumerate(["customer", "merchant", "merchant"])
        ]
        self.user = Client(HTTP_AUTHORIZATION="Bearer " + issue_token(self.customer))
        self.merchant = Client(HTTP_AUTHORIZATION="Bearer " + issue_token(self.owner))
        self.shop, self.other = [
            Restaurant.objects.create(owner=u, status="approved", name=u.username)
            for u in (self.owner, other)
        ]
        self.dish = Dish.objects.create(restaurant=self.shop, name="面", price_cents=1600)
        Dish.objects.create(restaurant=self.other, name="饭", price_cents=1800)
        self.url = API + f"shops/{self.other.id}/interest"

    def sale(self, days, qty):
        order = Order.objects.create(user=self.customer, restaurant=self.shop,
                                     order_no=str(days), status="settled")
        when = datetime.now().replace(hour=12) - timedelta(days=days)
        Order.objects.filter(pk=order.pk).update(created_at=when)
        OrderItem.objects.create(order=order, dish=self.dish, quantity=qty, unit_price_cents=1600)

    def test_cold_start(self):
        self.assertEqual(self.client.get(API+"shops").json()["shops"][0]["reason"], "新店尝鲜")

    def test_interests(self):
        self.assertEqual(self.client.post(self.url).status_code, 401)
        self.assertEqual(self.merchant.post(self.url).status_code, 403)
        self.user.post(self.url, {"favorite": True}, content_type="application/json")
        self.assertTrue(self.user.post(self.url, {}, content_type="application/json").json()["favorite"])
        self.assertEqual(ShopInterest.objects.count(), 1)
        path = API+"shops?sort=favorites"
        self.assertEqual(self.client.get(path).json()["shops"], [])
        self.assertEqual(self.user.get(path).json()["shops"][0]["id"], self.other.id)
        self.user.post(self.url, {"favorite": False}, content_type="application/json")
        self.assertEqual(self.user.get(path).json()["shops"], [])

    def test_ranking(self):
        self.sale(2, 1)
        self.user.post(self.url, {"favorite": True}, content_type="application/json")
        top = self.user.get(API+"shops").json()["shops"][0]
        self.assertEqual(top["id"], self.other.id)
        self.assertIn("收藏", top["reason"])
        self.assertEqual(self.user.get(API+"shops?sort=sales").json()["shops"][0]["id"], self.shop.id)
        rec = self.user.get(API+f"shops/{self.shop.id}/recommend").json()
        self.assertTrue(rec["personalized"])

    def test_forecast(self):
        for n in range(36):
            self.sale(n, 6 if n else 900)
        row = self.merchant.get(API+"merchant/forecast").json()["forecast"]["dishes"][0]
        self.assertEqual(row["predicted7Days"], 42)
        self.assertEqual(row["evaluation"]["model"]["mae"], 0)
        self.assertEqual(row["predictedDaily"][0]["slots"], [0, 6, 0, 0])

    def test_holdout(self):
        days = [datetime(2026, 1, 1).date()+timedelta(days=i) for i in range(35)]
        slots = [[0, 3, 0, 0] for _ in days]
        slots[-1][1] = 73
        result = backtest(slots, days)
        self.assertEqual(result["predicted"], [3]*7)
        self.assertEqual(result["model"]["mae"], 10)
        self.assertIsNone(errors([0], [3])["mape"])
        self.assertIsNone(backtest([[0]*4]*35, days))


    def test_experiment(self):
        from django.core.management import call_command
        from io import StringIO

        self.sale(10, 4)
        self.sale(2, 3)
        Restaurant.objects.update(created_at=datetime.now()-timedelta(days=60))
        output = StringIO()
        call_command("evaluate_ai", stdout=output)
        self.assertIn("Top2", output.getvalue())
        self.assertIn("MAE", output.getvalue())

    def test_diversify(self):
        from types import SimpleNamespace
        from .ai_recommend import diversify

        shops = [SimpleNamespace(category=i) for i in (1, 1, 1, 2)]
        self.assertEqual([s.category for s in diversify(shops)], [1, 1, 2, 1])

