#!/bin/sh
# Seed the WordPress demo DB with realistic-looking FAKE data, so the impact
# demo shows what an attacker actually steals: accounts, emails, password
# hashes, contact-form submissions, API keys. Every row is fabricated —
# example/reserved domains only, no real person, ever.
set -eu
cd "$(dirname "$0")"

echo "[1/3] creating 20 demo users (fake, example domains)"
i=1
while [ $i -le 20 ]; do
  docker compose exec -T fpm php /wp-cli.phar user create \
    "demo.user$i" "demo.user$i@example.org" \
    --role=subscriber --first_name="Demo$i" --last_name="User" \
    --allow-root >/dev/null
  i=$((i+1))
done

echo "[2/3] creating fake contact-form table + submissions (GDPR-looking)"
docker compose exec -T db mariadb -uwpdemo -pdemo-notsecret wpdemo <<'SQL'
CREATE TABLE IF NOT EXISTS wp_demo_inquiries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(191) NOT NULL,
  email VARCHAR(191) NOT NULL,
  phone VARCHAR(64) DEFAULT '',
  message TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO wp_demo_inquiries (name, email, phone, message) VALUES
  ('Jane Doe', 'jane.doe@example.org', '+33 6 12 34 56 78', 'Quote request for the premium plan'),
  ('John Smith', 'john.smith@example.org', '+33 7 88 99 00 11', 'Callback please, interested in annual billing'),
  ('Marie Martin', 'marie.martin@example.net', '', 'Question about my invoice #1042'),
  ('Ade Balogun', 'ade.balogun@example.com', '+225 07 00 00 00', 'Shipping to Abidjan, is it possible?'),
  ('Claire Dupuis', 'claire.dupuis@example.org', '+33 6 55 44 33 22', 'Demo of the pro dashboard please');
SQL

echo "[3/3] planting a fake API key in options (what lives in a real DB)"
docker compose exec -T fpm php /wp-cli.phar option update demo_stripe_key \
  'sk_demo_FAKE_NOT_A_SECRET_000000000000000000000000000' --allow-root >/dev/null

echo "seeded. counts:"
docker compose exec -T db mariadb -uwpdemo -pdemo-notsecret wpdemo -N -e \
  "SELECT 'users', COUNT(*) FROM wp_users UNION ALL SELECT 'inquiries', COUNT(*) FROM wp_demo_inquiries;"
