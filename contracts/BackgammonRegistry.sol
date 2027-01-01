// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title BackgammonRegistry
/// @notice Records Backgammon Arena (backgammon) match results onchain.
/// @dev Gameplay happens offchain. Exactly two transactions per match:
///      startMatch() commits a hash of the dice seed, finishMatch() reveals
///      the seed and records the result, so the dice sequence can be
///      re-derived and checked by anyone. No money is involved: this
///      contract has no owner, no admin functions and no payable functions,
///      and it never holds funds. Chain-agnostic: deployable as-is on any
///      EVM chain (first deployment target: Soneium).
contract BackgammonRegistry {
    struct Match {
        address player;
        uint8 mode; // 0 = vs AI (future modes can be added client-side)
        bytes32 seedCommitment; // keccak256(seed)
        bool finished;
        bool won;
        uint8 points; // 1 normal, 2 gammon, 3 backgammon
        bytes32 recordHash; // hash of the full offchain game record
        uint64 startedAt;
        uint64 finishedAt;
    }

    struct Stats {
        uint64 started;
        uint64 finished;
        uint64 wins;
        uint64 losses;
        uint64 winStreak;
        uint64 bestStreak;
        uint64 lastPlayed;
    }

    uint256 public nextMatchId = 1;
    uint256 public totalStarted;
    uint256 public totalFinished;
    uint256 public totalPlayers;

    mapping(uint256 => Match) private _matches;
    mapping(address => Stats) private _stats;

    event MatchStarted(
        uint256 indexed matchId,
        address indexed player,
        uint8 mode,
        bytes32 seedCommitment,
        uint256 timestamp
    );
    event MatchFinished(
        uint256 indexed matchId,
        address indexed player,
        bool won,
        uint8 points,
        bytes32 recordHash,
        bytes32 seed,
        uint256 timestamp
    );

    /// @notice Start a match: commit the dice-seed hash. Transaction 1 of 2.
    /// @return matchId Id to pass to finishMatch.
    function startMatch(uint8 mode, bytes32 seedCommitment) external returns (uint256 matchId) {
        require(seedCommitment != bytes32(0), "empty commitment");
        matchId = nextMatchId++;
        _matches[matchId] = Match({
            player: msg.sender,
            mode: mode,
            seedCommitment: seedCommitment,
            finished: false,
            won: false,
            points: 0,
            recordHash: bytes32(0),
            startedAt: uint64(block.timestamp),
            finishedAt: 0
        });
        Stats storage s = _stats[msg.sender];
        if (s.started == 0) totalPlayers += 1;
        s.started += 1;
        s.lastPlayed = uint64(block.timestamp);
        totalStarted += 1;
        emit MatchStarted(matchId, msg.sender, mode, seedCommitment, block.timestamp);
    }

    /// @notice Finish a match: reveal the seed and record the result.
    ///         Transaction 2 of 2. Only the match player, only once, and the
    ///         revealed seed must match the commitment from startMatch.
    function finishMatch(
        uint256 matchId,
        bool won,
        uint8 points,
        bytes32 recordHash,
        bytes32 seed
    ) external {
        Match storage m = _matches[matchId];
        require(m.player != address(0), "match not found");
        require(m.player == msg.sender, "not your match");
        require(!m.finished, "already finished");
        require(points >= 1 && points <= 3, "points must be 1-3");
        require(keccak256(abi.encodePacked(seed)) == m.seedCommitment, "seed mismatch");

        m.finished = true;
        m.won = won;
        m.points = points;
        m.recordHash = recordHash;
        m.finishedAt = uint64(block.timestamp);

        Stats storage s = _stats[msg.sender];
        s.finished += 1;
        if (won) {
            s.wins += 1;
            s.winStreak += 1;
            if (s.winStreak > s.bestStreak) s.bestStreak = s.winStreak;
        } else {
            s.losses += 1;
            s.winStreak = 0;
        }
        s.lastPlayed = uint64(block.timestamp);
        totalFinished += 1;
        emit MatchFinished(matchId, msg.sender, won, points, recordHash, seed, block.timestamp);
    }

    function getMatch(uint256 matchId) external view returns (Match memory) {
        return _matches[matchId];
    }

    function playerStats(address player) external view returns (Stats memory) {
        return _stats[player];
    }

    function globalStats()
        external
        view
        returns (uint256 started, uint256 finished, uint256 players)
    {
        return (totalStarted, totalFinished, totalPlayers);
    }
}
