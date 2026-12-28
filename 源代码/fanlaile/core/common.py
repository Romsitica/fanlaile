"""公共接口：图片上传（头像、许可证、菜品图等共用）。

上传允许未登录调用（入驻申请提交许可证照片时还没账号），按 IP 限流防刷。
"""
import secrets

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

from .accounts import _client_ip, _hit
from .auth import ApiError, api, ok

MAX_UPLOAD_BYTES = 5 * 1024 * 1024

_MAGIC = [
    (b"\xff\xd8\xff", "jpg"),
    (b"\x89PNG\r\n\x1a\n", "png"),
    (b"GIF87a", "gif"),
    (b"GIF89a", "gif"),
]


def _sniff(head: bytes):
    for sig, ext in _MAGIC:
        if head.startswith(sig):
            return ext
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


@api(methods=("POST",))
def upload_image(request):
    if _hit(f"upload:ip:{_client_ip(request)}", 30, 3600):
        raise ApiError("上传过于频繁，请稍后再试", status=429)
    upload = request.FILES.get("file") or request.FILES.get("image")
    if upload is None:
        raise ApiError("缺少上传文件")
    if upload.size > MAX_UPLOAD_BYTES:
        raise ApiError("图片不能超过 5MB")
    data = upload.read()
    ext = _sniff(data[:16])
    if not ext:
        raise ApiError("只支持 jpg / png / webp / gif 图片")
    name = f"uploads/{secrets.token_hex(12)}.{ext}"
    saved = default_storage.save(name, ContentFile(data))
    return ok(url=default_storage.url(saved), size=len(data))
