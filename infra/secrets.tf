# Empty places for secrets. A person fills each one in the console (Parameter Store), so that no
# value ever passes through this code or its state. See docs/runbooks/release.md.
locals {
  secrets = toset([
    # Four logins. Each address ends in ?sslmode=verify-full
    "DATABASE_API_URL",
    "DATABASE_PUBLIC_URL",
    "DATABASE_WORKER_URL",
    "DATABASE_OWNER_URL", # migrations only
    # Administrators. They hold the word none, except during the first set-up or a restore.
    "DATABASE_ADMIN_URL",
    "RESTORE_COPY_URL",
    "OIDC_CLIENT_SECRET", # from the identity provider
    "SMTP_URL",           # smtps:// address and login of the mail service
    "PUSH_PRIVATE_KEY",   # only when `push` is set; made by `web-push generate-vapid-keys`
    "PAYMENTS",           # only when `payments` is set; restricted keys, see the release runbook
  ])
}

resource "aws_ssm_parameter" "setting" {
  for_each = local.secrets
  name     = "/${local.name}/${each.key}"
  type     = "SecureString"
  # Written once and never read back. Raising the number would overwrite what the person entered.
  value_wo         = "none"
  value_wo_version = 1
}
