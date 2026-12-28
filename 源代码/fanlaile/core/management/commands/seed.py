"""初始化管理员账号与平台默认配置（幂等，可重复执行）。"""
import os

from django.contrib.auth.hashers import make_password
from django.core.management.base import BaseCommand

from core.models import PlatformConfig, User


class Command(BaseCommand):
    help = "初始化「饭来了」管理员账号与平台配置"

    def handle(self, *args, **options):
        phone = os.environ.get("FL_ADMIN_PHONE", "13800000001")
        password = os.environ.get("FL_ADMIN_PASSWORD", "fladmin123")
        if User.objects.filter(phone=phone).exists():
            self.stdout.write(f"[seed] 管理员 {phone} 已存在，跳过")
        else:
            User.objects.create(
                username=phone,
                phone=phone,
                role=User.ROLE_ADMIN,
                real_name="平台管理员",
                nickname="管理员",
                is_staff=True,
                is_superuser=True,
                password=make_password(password),
            )
            self.stdout.write(self.style.SUCCESS(f"[seed] 已创建管理员 {phone} / {password}"))

        config = PlatformConfig.load()
        changed = []
        if not config.service_phone:
            config.service_phone = "400-000-0000"
            changed.append("service_phone")
        if changed:
            config.save(update_fields=changed + ["updated_at"])
        self.stdout.write(f"[seed] 平台配置: 抽成 {config.commission_rate}% · 客服 {config.service_phone}")
