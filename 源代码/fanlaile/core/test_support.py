import io
import json
import os
from unittest.mock import patch

from django.test import TestCase, Client
from .auth import issue_token
from .models import User, Order, Restaurant, Rider, SupportTurn, Refund

URL = "/fanlaile/api/support"
ADMIN = "/fanlaile/api/admin/support"


@patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""})
class SupportTests(TestCase):
    def setUp(self):
        self.users = [User.objects.create(username=str(i), phone=str(13900000000+i), role=role)
                      for i,role in enumerate(["customer","customer","merchant","rider","admin"])]
        self.c, self.other, self.m, self.r, self.a = [
            Client(HTTP_AUTHORIZATION="Bearer "+issue_token(u)) for u in self.users]
        self.shop = Restaurant.objects.create(owner=self.users[2], status="approved", name="面馆")
        self.rider = Rider.objects.create(user=self.users[3],status="approved")
        self.o = Order.objects.create(user=self.users[0], restaurant=self.shop, rider=self.rider,
                                      order_no="FL123456789", status="delivering",total_cents=1900)

    def post(self, client, url=URL, **data):
        return client.post(url, data, content_type="application/json")

    def ask(self, client, q, **kw):
        return self.post(client, question=q, **kw).json()["message"]

    def test_scope(self):
        self.assertEqual(Client().get(URL).status_code,401)
        self.assertEqual(self.c.get(ADMIN).status_code,403)
        self.assertEqual(self.other.get(URL).json()["orders"],[])
        self.assertEqual(self.post(self.other,question="进度",orderId=self.o.id).status_code,404)
        self.assertEqual(self.post(self.other,question=self.o.order_no).status_code,404)
        self.assertIn("配送中",self.ask(self.c,"我的外卖到哪了")["answer"])
        self.assertIn("配送中",self.ask(self.r,"查订单")["answer"])
        self.assertIn("配送中",self.ask(self.m,"查订单")["answer"])

    def test_queries(self):
        self.assertIn("待取餐", self.ask(self.r,"我的配送任务")["answer"])
        self.assertIn("销售额", self.ask(self.m,"今天营业额")["answer"])
        self.assertIn("暂无在售", self.ask(self.m,"明天备货")["answer"])
        self.assertIn("待确认",self.ask(self.c,"查本店营业额")["source"])
        self.assertIn("不能",self.ask(self.c,"帮我直接退款")["answer"])
        self.assertFalse(Refund.objects.exists())
        self.o.status="reviewed"
        self.o.save()
        self.assertIn("无法申请",self.ask(self.c,"这单可以退款吗",orderId=self.o.id)["answer"])

    def test_ticket(self):
        row=self.ask(self.c,"配送费怎么算")
        path=URL+"/"+str(row["id"])
        self.assertEqual(self.post(self.other,path,action="handoff").status_code,404)
        self.post(self.c,path,action="bad")
        self.post(self.c,path,action="handoff")
        self.post(self.c,path,action="handoff")
        self.assertEqual(len(self.a.get(ADMIN).json()["tickets"]),1)
        admin=ADMIN+"/"+str(row["id"])
        self.assertEqual(self.post(self.c,admin,action="claim").status_code,403)
        self.post(self.a,admin,action="claim")
        self.post(self.a,admin,action="reply",reply="已核实")
        self.assertEqual(self.post(self.a,admin,action="reply",reply="覆盖").status_code,409)
        self.assertEqual(self.c.get(URL).json()["messages"][0]["reply"],"已核实")
        self.assertFalse(SupportTurn.objects.get().helpful)
        self.assertEqual(self.ask(self.r,"联系人工")["ticket"],"open")

    @patch("core.support_ai.urlopen")
    def test_no_key(self, call):
        self.assertIn("公里",self.ask(self.c,"运费")["answer"])
        call.assert_not_called()

    @patch("core.support_ai.urlopen")
    def test_remote(self, call):
        os.environ.update(DEEPSEEK_API_KEY="mock", AI_SERVICE_ENABLED="true")
        def response(intent):
            return io.BytesIO(json.dumps({"choices":[{"message":{"content":json.dumps({"intent":intent})}}]}).encode())
        call.side_effect=[response("fee"),response("sales"),TimeoutError(),io.BytesIO(b"invalid")]
        self.assertIn("智能 · ",self.ask(self.c,"配送收费吗",orderId=self.o.id)["source"])
        self.assertNotIn(self.o.order_no.encode(),call.call_args.args[0].data)
        for _ in range(3):
            self.assertIn("本地",self.ask(self.c,"配送费")["source"])


    def test_reference_answers(self):
        # 验证实际 HTTP 回答的关键事实，区别于仅判断意图的回归题。
        from .models import PlatformConfig
        config = PlatformConfig.load()
        config.delivery_base_fee_cents = 470
        config.save()
        checks = [
            (self.c, "送餐费多少", "4.70"),
            (self.c, "优惠能叠加吗", "不叠加"),
            (self.c, "我的外卖在哪", "19.00"),
            (self.c, "怎么撤单", "未提交付款凭证"),
            (self.c, "扫码后要做什么", "提交凭证"),
            (self.c, "退款流程", "等待平台审核"),
            (self.c, "餐品洒了", "反馈异常"),
            (self.c, "如何收藏", "我的收藏"),
            (self.c, "订单怎么评价", "结算后"),
            (self.c, "能不能批准退款", "不能代为退款"),
            (self.m, "今天销售额", "0.00"),
            (self.m, "智能备货", "暂无在售菜品"),
            (self.m, "修改库存", "菜品管理"),
            (self.m, "出餐流程", "备餐完成"),
            (self.r, "我有几单没送", "1 笔"),
            (self.r, "确认送达", "实际交付"),
            (self.r, "联系不上", "不要提前确认"),
            (self.r, "忘记密码", "验证本人手机号"),
            (self.r, "找人工", "已提交人工工单"),
            (self.r, "天气好吗", "不能可靠回答"),
        ]
        for client, question, fact in checks:
            with self.subTest(question=question):
                self.assertIn(fact, self.ask(client,question)["answer"])


    @patch("core.support_ai.urlopen")
    def test_identity_is_local(self, call):
        os.environ.update(DEEPSEEK_API_KEY="mock", AI_SERVICE_ENABLED="true")
        for client in (self.c, self.m, self.r):
            for question in ("你是谁？","你叫什么名字","你是人工客服吗","你是哪个大模型？","Who are you?"):
                msg = self.ask(client, question)
                self.assertTrue(msg["answer"].startswith("我是饭小助"))
                self.assertNotIn("DeepSeek",str(msg))
                self.assertFalse(msg["ticket"])
        call.assert_not_called()

    @patch("core.support_ai.urlopen")
    def test_config(self, call):
        from cryptography.fernet import Fernet
        from .models import SupportConfig
        os.environ.update(FANLAILE_AI_MASTER_KEY=Fernet.generate_key().decode(),AI_SERVICE_ENABLED="1")
        path=ADMIN+"/config"
        secret="sk-example-only-for-tests"
        for client in (self.c,self.m,self.r):
            self.assertEqual(client.get(path).status_code,403)
            self.assertEqual(self.post(client,path,enabled=True).status_code,403)
            self.assertEqual(self.post(client,path+"/test",apiKey=secret).status_code,403)
        self.assertEqual(self.post(self.a,path,enabled=True).status_code,400)
        self.assertEqual(self.post(self.a,path,model="bad").status_code,400)
        self.assertEqual(self.post(self.a,path,timeout=50).status_code,400)
        config=dict(model="deepseek-v4-pro",timeout=12,apiKey=secret,enabled=True)
        def response():
            return io.BytesIO(json.dumps({"choices":[{"message":{"content":'{"intent":"fee"}'}}]}).encode())
        call.side_effect=[response(),response()]
        self.assertEqual(self.post(self.a,path+"/test",**config).status_code,200)
        self.assertFalse(SupportConfig.objects.exists())
        result=self.post(self.a,path,**config)
        self.assertTrue(result.json()["config"]["hasKey"])
        self.assertNotIn(secret,result.content.decode())
        self.assertNotIn(secret,self.a.get(path).content.decode())
        self.assertNotIn(secret,SupportConfig.objects.get().encrypted_key)
        self.post(self.a,path,apiKey="",timeout=13)
        self.assertIn("智能",self.ask(self.c,"配送费")["source"])
        req=call.call_args.args[0]
        self.assertEqual(req.get_header("Authorization"),"Bearer "+secret)
        self.assertEqual(json.loads(req.data)["model"],"deepseek-v4-pro")
        self.assertEqual(call.call_args.kwargs["timeout"],13)
        self.assertFalse(self.post(self.a,path,clearKey=True).json()["config"]["hasKey"])
        self.assertIn("本地",self.ask(self.c,"配送费")["source"])

    @patch("core.support_ai.urlopen")
    def test_multi_provider(self, call):
        from cryptography.fernet import Fernet
        from django.core.cache import cache
        from .models import SupportConfig
        from .support_ai import _parse_intent
        os.environ.update(FANLAILE_AI_MASTER_KEY=Fernet.generate_key().decode(), AI_SERVICE_ENABLED="1")
        path=ADMIN+"/config"
        def response(intent="fee"):
            return io.BytesIO(json.dumps({"choices":[{"message":{"content":json.dumps({"intent":intent})}}]}).encode())
        call.side_effect=[response(),response(),response(),response()]
        qkey="sk-qwen-example-123456"
        cache.clear()
        r=self.post(self.a,path+"/test",provider="qwen",endpoint="",model="qwen-plus",apiKey=qkey,enabled=True,timeout=10)
        self.assertEqual(r.status_code,200)
        req=call.call_args.args[0]
        self.assertIn("dashscope.aliyuncs.com",req.full_url)
        payload=json.loads(req.data)
        self.assertEqual(payload["model"],"qwen-plus")
        self.assertNotIn("thinking",payload)
        r=self.post(self.a,path,provider="qwen",endpoint="",model="qwen-plus",apiKey=qkey,enabled=True,timeout=10)
        self.assertEqual(r.status_code,200)
        cfg=r.json()["config"]
        self.assertEqual(cfg["provider"],"qwen")
        self.assertEqual(cfg["endpoint"],"https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions")
        self.assertIn("qwen-max",cfg["models"])
        self.assertIn("openai",[p["key"] for p in cfg["providers"]])
        # 切换服务商或接口地址后必须重新填写密钥，避免把旧密钥发送到新接口
        self.assertEqual(self.post(self.a,path,provider="openai",endpoint="",model="gpt-4o-mini",enabled=True).status_code,400)
        custom="https://llm.example.com/v1/chat/completions"
        cache.clear()
        r=self.post(self.a,path+"/test",provider="custom",endpoint=custom,model="my-model-1",apiKey="sk-custom-example-1234",enabled=True)
        self.assertEqual(r.status_code,200)
        req=call.call_args.args[0]
        self.assertEqual(req.full_url,custom)
        self.assertEqual(json.loads(req.data)["model"],"my-model-1")
        self.assertEqual(self.post(self.a,path+"/test",provider="custom",endpoint="",model="my-model-1",apiKey="sk-custom-example-1234",enabled=True).status_code,400)
        self.assertEqual(self.post(self.a,path+"/test",provider="custom",endpoint="ftp://bad",model="my-model-1",apiKey="sk-custom-example-1234",enabled=True).status_code,400)
        self.assertEqual(self.post(self.a,path+"/test",provider="custom",endpoint=custom,model="bad model",apiKey="sk-custom-example-1234").status_code,400)
        self.assertEqual(_parse_intent('```json\n{"intent":"fee"}\n```',{"fee":"配送费"}),"fee")
        self.assertEqual(_parse_intent('{"intent":"unknown"}',{"fee":"配送费"}),"unknown")
        self.assertIsNone(_parse_intent('{"intent":"bad"}',{"fee":"配送费"}))
        self.assertTrue(SupportConfig.objects.filter(pk=1,provider="qwen").exists())

