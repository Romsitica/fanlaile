"""接口鉴权：基于令牌的登录态、角色校验与统一响应。

与原「果子来了」项目保持同样的约定：Authorization: Bearer <token>，
业务错误抛 ApiError，由 api 装饰器统一转换成 {"ok": false, "error": "..."}。
"""
import json
import re
import secrets
from functools import wraps

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt

from .models import AuthToken

TOKEN_HEADER = "Authorization"


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def issue_token(user) -> str:
    key = secrets.token_hex(24)
    AuthToken.objects.create(key=key, user=user)
    return key


def current_user(request):
    header = request.headers.get(TOKEN_HEADER, "")
    key = header[7:].strip() if header.startswith("Bearer ") else request.GET.get("token", "")
    if not key:
        return None
    token = AuthToken.objects.select_related("user").filter(key=key).first()
    return token.user if token else None


def revoke_token(request):
    header = request.headers.get(TOKEN_HEADER, "")
    if header.startswith("Bearer "):
        AuthToken.objects.filter(key=header[7:].strip()).delete()


def body(request) -> dict:
    if not request.body:
        return {}
    try:
        data = json.loads(request.body.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise ApiError("请求数据格式有误")
    if not isinstance(data, dict):
        raise ApiError("请求数据格式有误")
    return data


INTEGER_RE = re.compile(r"-?\d+")


def to_int(value, field, default=None, minimum=None, maximum=None):
    if value is None or value == "":
        if default is None:
            raise ApiError(f"缺少参数：{field}")
        return default
    if isinstance(value, bool) or isinstance(value, float):
        raise ApiError(f"参数 {field} 需为整数")
    if isinstance(value, int):
        number = value
    elif isinstance(value, str) and INTEGER_RE.fullmatch(value.strip()):
        number = int(value.strip())
    else:
        raise ApiError(f"参数 {field} 需为整数")
    if minimum is not None and number < minimum:
        raise ApiError(f"参数 {field} 不能小于 {minimum}")
    if maximum is not None and number > maximum:
        raise ApiError(f"参数 {field} 不能大于 {maximum}")
    return number


def need_str(data, field, max_length=128, required=True, default=""):
    value = str(data.get(field, default) or "").strip()
    if required and not value:
        raise ApiError(f"缺少参数：{field}")
    if len(value) > max_length:
        raise ApiError(f"参数 {field} 长度不能超过 {max_length}")
    return value


def api(methods=("GET",), auth=False, roles=None):
    """统一包装 API：方法校验 → 登录校验 → 角色校验 → 异常兜底。

    roles 传允许访问的角色集合，如 ("merchant",)，管理员始终放行。
    """

    def decorator(fn):
        @csrf_exempt
        @wraps(fn)
        def wrapper(request, *args, **kwargs):
            if request.method not in methods:
                return JsonResponse(
                    {"ok": False, "error": f"不支持的请求方法 {request.method}"}, status=405
                )
            user = None
            if auth or roles:
                user = current_user(request)
                if user is None:
                    return JsonResponse({"ok": False, "error": "请先登录"}, status=401)
                if roles and user.role not in roles and user.role != "admin":
                    return JsonResponse({"ok": False, "error": "无权访问"}, status=403)
            request.user_obj = user
            try:
                return fn(request, *args, **kwargs)
            except ApiError as exc:
                return JsonResponse({"ok": False, "error": exc.message}, status=exc.status)

        return wrapper

    return decorator


def ok(**payload):
    return JsonResponse({"ok": True, **payload})


def fail(message, status=400):
    return JsonResponse({"ok": False, "error": message}, status=status)
