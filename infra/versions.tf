terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.75.0"
    }
  }
  # State holds addresses and settings, never a password. Keep it private all the same:
  #   tofu init -backend-config=staging.backend.hcl
  backend "s3" {
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = "eu-west-2" # London. Personal data stays in the United Kingdom.
  default_tags {
    tags = { service = "mosque-network", environment = var.environment }
  }
}
