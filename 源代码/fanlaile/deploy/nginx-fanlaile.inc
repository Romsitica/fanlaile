# 饭来了 · 四端子区（部署脚本复制到 /opt/fanlaile/nginx/fanlaile.inc，被原站点 include）
# 四个端各自独立子区：/fanlaile-user/、/fanlaile-merchant/、/fanlaile-rider/、/fanlaile-admin/
# 四端共用 /fanlaile/api/ 与 /fanlaile/media/；原 /fanlaile/ 重定向到用户端。

location = /fanlaile/api { return 301 /fanlaile/api/; }

location /fanlaile/api/ {
    proxy_pass http://127.0.0.1:8002;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
}

location /fanlaile/media/ {
    alias /opt/fanlaile/media/;
    add_header Cache-Control "public, max-age=2592000";
    access_log off;
}

# 原 /fanlaile/ 子区统一重定向到用户端
location = /fanlaile { return 301 /fanlaile-user/; }
location /fanlaile/ { return 301 /fanlaile-user/; }

# 用户端
location = /fanlaile-user { return 301 /fanlaile-user/; }
location /fanlaile-user/ {
    root /opt/fanlaile/www;
    try_files $uri $uri/ /fanlaile-user/index.html;
}

# 商户端
location = /fanlaile-merchant { return 301 /fanlaile-merchant/; }
location /fanlaile-merchant/ {
    root /opt/fanlaile/www;
    try_files $uri $uri/ /fanlaile-merchant/index.html;
}

# 外卖员端
location = /fanlaile-rider { return 301 /fanlaile-rider/; }
location /fanlaile-rider/ {
    root /opt/fanlaile/www;
    try_files $uri $uri/ /fanlaile-rider/index.html;
}

# 管理员端
location = /fanlaile-admin { return 301 /fanlaile-admin/; }
location /fanlaile-admin/ {
    root /opt/fanlaile/www;
    try_files $uri $uri/ /fanlaile-admin/index.html;
}
