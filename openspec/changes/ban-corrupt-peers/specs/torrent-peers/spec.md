# Spec Delta

## Purpose

How the player treats the peers of a torrent: which peers it keeps connected and which it refuses, so that a misbehaving peer cannot waste the download and stall playback.

## ADDED Requirements

### Requirement: Ban peers proven to send corrupt data
When a piece is verified, the player SHALL ban every peer that sent a block of that piece whose contents differ from the verified piece. A ban disconnects the peer at once.

#### Scenario: A peer sends a corrupt block
- **GIVEN** a torrent with an honest peer and a peer that answers requests with altered data
- **WHEN** a piece that the lying peer contributed to fails verification and is then downloaded and verified
- **THEN** the lying peer is disconnected and banned

#### Scenario: Playback keeps going
- **GIVEN** a video torrent with an honest seed and a peer that sends altered data
- **WHEN** the video is read from start to end
- **THEN** every byte read matches the original file
- **AND** the lying peer is banned

### Requirement: No ban without proof
The player SHALL NOT ban a peer whose blocks all matched the verified data, even when it contributed to pieces that failed verification.

#### Scenario: An honest peer shares a failed piece
- **GIVEN** an honest peer and a lying peer both sent blocks of the same piece
- **WHEN** that piece fails verification and is later verified
- **THEN** only the lying peer is banned and the honest peer stays connected

#### Scenario: A torrent without corrupt data
- **WHEN** a torrent downloads with no piece failing verification
- **THEN** no peer is banned

#### Scenario: The same good block arrives twice
- **WHEN** two peers send the same correct block of a piece (for example after a slow request was given to a faster peer)
- **THEN** neither peer is banned

### Requirement: A banned peer stays out
The player SHALL NOT connect to a banned address again for the rest of the session, whether it is offered by a tracker, DHT or peer exchange, or connects to the player itself.

#### Scenario: Offered again by a tracker or DHT
- **GIVEN** a banned peer
- **WHEN** a tracker or DHT announces its address again
- **THEN** the player does not connect to it

#### Scenario: Another torrent in the same session
- **GIVEN** a peer banned while playing one torrent
- **WHEN** the user opens another torrent in the same session
- **THEN** the player does not connect to that peer for the new torrent either

#### Scenario: A new session
- **GIVEN** a peer was banned in an earlier session
- **WHEN** the player is started again
- **THEN** that peer may be connected to again

### Requirement: Web seeds are not banned
The player SHALL NOT ban a web seed (an HTTP source of the torrent); only peers are judged.

#### Scenario: A web seed sends data
- **WHEN** a web seed contributes blocks to a piece that later fails verification
- **THEN** the web seed is not banned
