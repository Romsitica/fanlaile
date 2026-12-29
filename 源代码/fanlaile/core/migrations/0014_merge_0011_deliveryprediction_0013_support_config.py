from django.db import migrations


class Migration(migrations.Migration):
    """合并配送预测（0011_deliveryprediction）与客服/推荐（0013_support_config）两条迁移分支。"""

    dependencies = [
        ("core", "0011_deliveryprediction"),
        ("core", "0013_support_config"),
    ]

    operations = []
