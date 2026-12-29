variable "environment" {
  description = "Each one has its own network, database, logins and secrets."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "Use staging or production."
  }
}

variable "public_host" {
  description = "Name of the public site, such as times.example.org."
  type        = string
}

variable "staff_host" {
  description = "Name of the staff workspace. It must differ from the public name."
  type        = string
  validation {
    condition     = var.staff_host != var.public_host
    error_message = "Staff need a separate host."
  }
}

variable "images" {
  description = "The four release images, each named by digest. Production gets the digests that staging ran."
  type        = object({ web = string, api = string, worker = string, migrate = string })
  validation {
    condition     = alltrue([for image in values(var.images) : can(regex("@sha256:[0-9a-f]{64}$", image))])
    error_message = "Name every image by its digest (@sha256:...), never by a tag."
  }
}

variable "identity" {
  description = "The OpenID Connect provider, and the value it reports after a second factor."
  type        = object({ issuer = string, client_id = string, mfa_amr = optional(string, ""), mfa_acr = optional(string, "") })
  validation {
    condition     = startswith(var.identity.issuer, "https://") && "${var.identity.mfa_amr}${var.identity.mfa_acr}" != ""
    error_message = "The issuer needs HTTPS, and mfa_amr or mfa_acr must be set."
  }
}

variable "mail_from" {
  description = "Sender of staff messages."
  type        = string
}

variable "push" {
  description = "Messages to browsers. The key is public. The contact is an address (mailto: or https:) that a browser's push service can write to. Leave empty for email only."
  type = object({
    public_key = string
    contact    = string
  })
  default = null
}

variable "payments" {
  description = "Set it only after each charity has signed off its accounts. `live` takes real money, `test` never does. The keys are a secret (PAYMENTS). Leave empty while nobody can give."
  type        = object({ mode = string })
  default     = null
  validation {
    condition     = var.payments == null || contains(["live", "test"], try(var.payments.mode, ""))
    error_message = "Use live or test."
  }
}

variable "alert_email" {
  description = "A shared mailbox that two people read. Alarms go there."
  type        = string
}

variable "database_class" {
  description = "Size of the database server. Check the price first."
  type        = string
  default     = "db.t4g.medium"
}

variable "telemetry_endpoint" {
  description = "OpenTelemetry collector for measurements. Empty: none are sent."
  type        = string
  default     = ""
}

variable "tls_policy" {
  description = "Name of Amazon's rule set for encrypted connections. Choose the recommended one with TLS 1.3 and 1.2 from its list of security policies for application load balancers."
  type        = string
  validation {
    condition     = can(regex("^ELBSecurityPolicy-TLS13-1-[23]-", var.tls_policy)) && !strcontains(var.tls_policy, "Ext")
    error_message = "Choose a policy for TLS 1.3, alone or with 1.2, and without Ext in its name. Others allow old, weak encryption."
  }
}
