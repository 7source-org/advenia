# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Ministries: every person linked to a Church sees its Ministries (name, description, icon and color); its Church
  administrators create, edit and delete them, in the app and through `/api/v1`, with audit entries and webhook events.
- Persons: every login now has a Person, and a Church's Links belong to Persons (the ground for people without a login).
  `GET /api/v1/me` gains `personId`, `phone` and `birthDate`.

### Changed

- Ministry leaders are keyed by Person in `/api/v1` and webhooks: `POST …/leaders` takes `{ personId }`, removal is
  `DELETE …/leaders/{personId}`, and a leader is `{ personId, name, photo }` (was `{ id, name, image }`).
