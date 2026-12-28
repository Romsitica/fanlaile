"""账户接口：图形/短信验证码、实名注册、登录、找回密码、个人资料。"""
import base64
import io
import json
import random
import re
import secrets
from datetime import datetime, timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db.models import F, Q

from .auth import (
    ApiError,
    api,
    body,
    issue_token,
    need_str,
    ok,
    revoke_token,
)
from .models import (
    AuthToken,
    Captcha,
    PlatformConfig,
    RateLimit,
    Restaurant,
    Rider,
    SmsCode,
    User,
)

PHONE_RE = re.compile(r"^1[3-9]\d{9}$")
NAME_RE = re.compile(r"^[\u4e00-\u9fa5A-Za-z·]{2,20}$")

CAPTCHA_TTL = 300
CAPTCHA_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"

SMS_CODE_TTL = 300
SMS_RESEND_SECONDS = 60
SMS_MAX_ATTEMPTS = 5
SMS_PHONE_HOURLY = 5
SMS_IP_HOURLY = 20
SMS_DAILY_TOTAL = 200


# ---------------------------------------------------------------- 通用工具
def _client_ip(request):
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    return (forwarded.split(",")[0].strip() or request.META.get("REMOTE_ADDR", ""))[:64]


def _hit(key, limit, window):
    """同一窗口内计次，超过 limit 返回 True（计数落库，多 worker 下准确）。"""
    now = datetime.now()
    RateLimit.objects.filter(expires_at__lt=now).delete()
    obj, created = RateLimit.objects.get_or_create(
        key=key,
        defaults={"count": 1, "expires_at": now + timedelta(seconds=window)},
    )
    if not created:
        RateLimit.objects.filter(key=key).update(count=F("count") + 1)
        obj.refresh_from_db()
    return obj.count > limit


# ---------------------------------------------------------------- 图形验证码
def _captcha_font(size=28):
    from PIL import ImageFont

    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/arial.ttf",
    ):
        try:
            return ImageFont.truetype(path, size)
        except Exception:
            continue
    return ImageFont.load_default()


def _make_captcha_image(code):
    """生成 120x44 的 PNG 图形验证码，返回 base64。"""
    from PIL import Image, ImageDraw

    width, height = 120, 44
    image = Image.new("RGB", (width, height), (247, 246, 243))
    draw = ImageDraw.Draw(image)
    for _ in range(5):
        draw.line(
            [
                (random.randint(0, width), random.randint(0, height)),
                (random.randint(0, width), random.randint(0, height)),
            ],
            fill=(random.randint(180, 220), random.randint(180, 220), random.randint(180, 220)),
            width=1,
        )
    font = _captcha_font(28)
    for index, char in enumerate(code):
        color = (random.randint(30, 120), random.randint(30, 120), random.randint(30, 120))
        draw.text(
            (12 + index * 26 + random.randint(-2, 2), random.randint(2, 9)),
            char,
            font=font,
            fill=color,
        )
    for _ in range(60):
        draw.point(
            (random.randint(0, width - 1), random.randint(0, height - 1)),
            fill=(random.randint(150, 230), random.randint(150, 230), random.randint(150, 230)),
        )
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


@api(methods=("GET",))
def captcha(request):
    """图形验证码：返回 captchaId + PNG（base64，前端拼 data:image/png;base64,）。"""
    if _hit(f"captcha:ip:{_client_ip(request)}", 60, 3600):
        raise ApiError("操作过于频繁，请稍后再试", status=429)
    code = "".join(secrets.choice(CAPTCHA_CHARS) for _ in range(4))
    captcha_id = secrets.token_hex(16)
    now = datetime.now()
    Captcha.objects.filter(expires_at__lt=now).delete()
    Captcha.objects.create(
        id=captcha_id,
        code_hash=make_password(code),
        expires_at=now + timedelta(seconds=CAPTCHA_TTL),
    )
    payload = {"captchaId": captcha_id, "image": _make_captcha_image(code), "ttl": CAPTCHA_TTL}
    if settings.DEBUG:
        payload["debugCode"] = code
    return ok(**payload)


# ---------------------------------------------------------------- 短信验证码
def _deliver_sms(phone, code):
    """发送验证码：SMS_MODE=aliyun 走真实阿里云通道，其余只打印日志。"""
    mode = getattr(settings, "SMS_MODE", "mock")
    access_key = getattr(settings, "SMS_ACCESS_KEY_ID", "")
    access_secret = getattr(settings, "SMS_ACCESS_KEY_SECRET", "")
    sign_name = getattr(settings, "SMS_SIGN_NAME", "")
    template_code = getattr(settings, "SMS_TEMPLATE_CODE", "")

    if mode != "aliyun" or not all([access_key, access_secret, sign_name, template_code]):
        if mode == "aliyun":
            print("[SMS] 短信配置不完整，回落 mock 模式", flush=True)
        print(f"[SMS-MOCK] {phone} 验证码 {code}（{SMS_CODE_TTL // 60} 分钟内有效）", flush=True)
        return

    try:
        from alibabacloud_dypnsapi20170525.client import Client
        from alibabacloud_dypnsapi20170525 import models as dypns_models
        from alibabacloud_tea_openapi import models as open_models
    except ImportError:
        print("[SMS] 缺少 SDK：pip install alibabacloud_dypnsapi20170525", flush=True)
        raise ApiError("短信服务未就绪，请稍后重试", status=503)

    config = open_models.Config(access_key_id=access_key, access_key_secret=access_secret)
    config.endpoint = "dypnsapi.aliyuncs.com"
    valid_minutes = getattr(settings, "SMS_VALID_MINUTES", 5)
    sms_request = dypns_models.SendSmsVerifyCodeRequest(
        phone_number=phone,
        sign_name=sign_name,
        template_code=template_code,
        template_param=json.dumps({"code": str(code), "min": str(valid_minutes)}, ensure_ascii=False),
        return_verify_code=False,
    )
    try:
        response = Client(config).send_sms_verify_code(sms_request)
    except Exception as exc:
        print(f"[SMS] 短信调用异常: {exc}", flush=True)
        raise ApiError("短信发送失败，请稍后重试", status=503)

    if response.body.code != "OK":
        print(f"[SMS] 短信返回失败: {response.body.code} {response.body.message}", flush=True)
        raise ApiError("短信发送失败，请稍后重试", status=503)


def _check_sms(phone, code):
    """校验短信验证码但不消费；错误次数累加。"""
    record = SmsCode.objects.filter(phone=phone, used=False).first()
    if record is None:
        raise ApiError("验证码已失效，请重新获取")
    if record.expires_at < datetime.now():
        raise ApiError("验证码已过期，请重新获取")
    if record.attempts >= SMS_MAX_ATTEMPTS:
        raise ApiError("错误次数过多，请重新获取验证码")
    if not check_password(code, record.code_hash):
        record.attempts += 1
        record.save(update_fields=["attempts"])
        left = SMS_MAX_ATTEMPTS - record.attempts
        raise ApiError(f"验证码不正确，还可尝试 {left} 次" if left > 0 else "错误次数过多，请重新获取验证码")
    return record


def _consume_sms(phone, code):
    record = _check_sms(phone, code)
    if not SmsCode.objects.filter(pk=record.pk, used=False).update(used=True):
        raise ApiError("验证码已失效，请重新获取")


def _consume_captcha(captcha_id, captcha_code):
    record = Captcha.objects.filter(id=captcha_id, used=False).first()
    if record is None:
        raise ApiError("图形验证码已失效，请刷新")
    if record.expires_at < datetime.now():
        raise ApiError("图形验证码已过期，请刷新")
    if not check_password(captcha_code.strip().upper(), record.code_hash):
        Captcha.objects.filter(id=captcha_id).update(used=True)
        raise ApiError("图形验证码不正确，请刷新后重试")
    if not Captcha.objects.filter(id=captcha_id, used=False).update(used=True):
        raise ApiError("图形验证码已失效，请刷新")


def consume_verification(data):
    """注册/入驻统一校验：图形码 + 短信码（各消费一次）。"""
    phone = need_str(data, "phone", max_length=11)
    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    captcha_id = need_str(data, "captchaId", max_length=32)
    captcha_code = need_str(data, "captchaCode", max_length=8)
    sms_code = need_str(data, "smsCode", max_length=6)
    _consume_captcha(captcha_id, captcha_code)
    _consume_sms(phone, sms_code)
    return phone


@api(methods=("POST",))
def sms_send(request):
    data = body(request)
    phone = need_str(data, "phone", max_length=11)
    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    purpose = need_str(data, "purpose", max_length=16, required=False, default="register")
    if purpose not in ("register", "reset"):
        raise ApiError("验证码用途不正确")
    exists = User.objects.filter(phone=phone).exists()
    if purpose == "register" and exists:
        raise ApiError("该手机号已注册，请直接登录")
    if purpose == "reset" and not exists:
        raise ApiError("该手机号未注册", status=404)
    ip = _client_ip(request)
    today = datetime.now().strftime("%Y%m%d")
    if (
        _hit(f"sms:phone:{phone}", SMS_PHONE_HOURLY, 3600)
        or _hit(f"sms:ip:{ip}", SMS_IP_HOURLY, 3600)
        or _hit(f"sms:day:{today}", SMS_DAILY_TOTAL, 86400)
    ):
        raise ApiError("获取验证码过于频繁，请稍后再试", status=429)
    if _hit(f"sms:cooldown:{phone}", 1, SMS_RESEND_SECONDS):
        raise ApiError(f"请 {SMS_RESEND_SECONDS} 秒后再获取验证码", status=429)
    code = f"{secrets.randbelow(1000000):06d}"
    SmsCode.objects.filter(phone=phone, used=False).update(used=True)
    SmsCode.objects.create(
        phone=phone,
        code_hash=make_password(code),
        expires_at=datetime.now() + timedelta(seconds=SMS_CODE_TTL),
        ip=ip,
    )
    _deliver_sms(phone, code)
    payload = {"retryAfter": SMS_RESEND_SECONDS, "ttl": SMS_CODE_TTL}
    if settings.DEBUG and getattr(settings, "SMS_MODE", "mock") == "mock":
        payload["debugCode"] = code
    return ok(**payload)


@api(methods=("POST",))
def sms_verify(request):
    """找回密码第一步：只验证不消费。"""
    data = body(request)
    phone = need_str(data, "phone", max_length=11)
    code = need_str(data, "code", max_length=6)
    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    _check_sms(phone, code)
    return ok(verified=True)


@api(methods=("POST",))
def password_reset(request):
    data = body(request)
    phone = need_str(data, "phone", max_length=11)
    code = need_str(data, "code", max_length=6)
    password = need_str(data, "password", max_length=64)
    confirm = need_str(data, "confirmPassword", max_length=64)
    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    if len(password) < 6:
        raise ApiError("密码至少 6 位")
    if password != confirm:
        raise ApiError("两次输入的密码不一致")
    user = User.objects.filter(phone=phone).first()
    if user is None:
        raise ApiError("该手机号未注册", status=404)
    _consume_sms(phone, code)
    user.password = make_password(password)
    user.save(update_fields=["password"])
    AuthToken.objects.filter(user=user).delete()
    return ok()


# ---------------------------------------------------------------- 注册 / 登录
def validate_password_pair(data):
    password = need_str(data, "password", max_length=64)
    confirm = need_str(data, "confirmPassword", max_length=64)
    if len(password) < 6:
        raise ApiError("密码至少 6 位")
    if password != confirm:
        raise ApiError("两次输入的密码不一致")
    return password


@api(methods=("POST",))
def register(request):
    """食客实名注册：真实姓名 + 手机号短信验证（不采集身份证号）。"""
    data = body(request)
    phone = need_str(data, "phone", max_length=11)
    real_name = need_str(data, "realName", max_length=32)
    password = validate_password_pair(data)
    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    if not NAME_RE.match(real_name):
        raise ApiError("请输入 2-20 位真实姓名")
    if User.objects.filter(phone=phone).exists():
        raise ApiError("该手机号已注册，请直接登录")
    consume_verification(data)
    user = User.objects.create(
        username=phone,
        phone=phone,
        role=User.ROLE_CUSTOMER,
        real_name=real_name,
        nickname=real_name,
        password=make_password(password),
    )
    return ok(token=issue_token(user), user=user.to_dict())


@api(methods=("POST",))
def login(request):
    data = body(request)
    password = need_str(data, "password", max_length=64)
    account = need_str(data, "account", max_length=32, required=False) or need_str(
        data, "phone", max_length=11
    )
    user = User.objects.filter(Q(phone=account) | Q(username=account)).first()
    if user is None or not check_password(password, user.password):
        raise ApiError("账号或密码不正确", status=401)
    if not user.is_active:
        raise ApiError("账号已被停用，请联系管理员", status=403)
    user.last_login = datetime.now()
    user.save(update_fields=["last_login"])
    return ok(token=issue_token(user), user=user.to_dict())


@api(methods=("POST",), auth=True)
def logout(request):
    revoke_token(request)
    return ok()


@api(methods=("GET",), auth=True)
def me(request):
    user = request.user_obj
    payload = {"user": user.to_dict()}
    if user.role == User.ROLE_MERCHANT:
        restaurant = Restaurant.objects.filter(owner=user).first()
        payload["restaurant"] = restaurant.to_dict() if restaurant else None
    if user.role == User.ROLE_RIDER:
        rider = Rider.objects.filter(user=user).first()
        payload["rider"] = rider.to_dict() if rider else None
    if user.role == User.ROLE_ADMIN:
        payload["config"] = PlatformConfig.load().to_dict()
    return ok(**payload)


@api(methods=("POST", "PUT"), auth=True)
def update_profile(request):
    data = body(request)
    user = request.user_obj
    changed = []
    if "nickname" in data:
        user.nickname = need_str(data, "nickname", max_length=32, required=False)
        changed.append("nickname")
    if "avatarUrl" in data:
        user.avatar_url = need_str(data, "avatarUrl", max_length=512, required=False)
        changed.append("avatar_url")
    if changed:
        user.save(update_fields=changed)
    return ok(user=user.to_dict())
