output "address" {
  description = "Point both site names here."
  value       = aws_lb.main.dns_name
}

output "certificate_records" {
  description = "Add these records at the domain host. The certificate waits for them."
  value       = aws_acm_certificate.site.domain_validation_options
}

output "database" {
  description = "Server name for the DATABASE_ secrets."
  value       = aws_db_instance.main.address
}

output "one_off" {
  description = "Settings for a one-off command. See docs/runbooks/release.md."
  value = {
    cluster        = aws_ecs_cluster.main.name
    subnets        = aws_subnet.app[*].id
    security_group = aws_security_group.tier["worker"].id
  }
}
